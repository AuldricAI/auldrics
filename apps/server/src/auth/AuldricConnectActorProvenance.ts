// @effect-diagnostics nodeBuiltinImport:off - this is a local Auldric SQLite sidecar, deliberately separate from T3 state.sqlite.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { AuthSessionId, type EnvironmentVerifiedActor } from "@t3tools/contracts";
import {
  type ConnectCloudActorCarrier,
  type ConnectCloudUserIdentity,
  normalizeConnectCloudIssuer,
} from "@t3tools/shared/connectAuth";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { migrationManifest } from "../persistence/Migrations.ts";
import * as AuldricMarketingStateRoot from "./AuldricMarketingStateRoot.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import {
  CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME,
  signConnectCloudUserSessionSubject,
  verifyConnectCloudUserSessionSubject,
} from "./utils.ts";

const SCHEMA_NAMESPACE = "auldric-marketing-connect-actor";
const SCHEMA_VERSION = 1;
const SIDECAR_FILENAME = "auth-provenance.sqlite";
const AUTH_SCHEMA_PREFIX = "auldric_marketing_auth_";

const normalizeSql = (value: string) =>
  value
    .replace(/\s+/gu, " ")
    .replace(/\s*([(),=])\s*/gu, "$1")
    .trim()
    .toLowerCase();

const tableDefinitions = {
  auldric_marketing_auth_schema: `
    CREATE TABLE auldric_marketing_auth_schema (
      namespace TEXT NOT NULL PRIMARY KEY,
      version INTEGER NOT NULL,
      schema_fingerprint TEXT NOT NULL,
      CHECK (namespace = 'auldric-marketing-connect-actor'),
      CHECK (version = 1)
    ) STRICT
  `,
  auldric_marketing_auth_cloud_link: `
    CREATE TABLE auldric_marketing_auth_cloud_link (
      singleton INTEGER NOT NULL PRIMARY KEY,
      generation TEXT NOT NULL,
      issuer TEXT NOT NULL,
      subject TEXT NOT NULL,
      signed_carrier TEXT NOT NULL,
      CHECK (singleton = 1)
    ) STRICT
  `,
  auldric_marketing_auth_session_actor: `
    CREATE TABLE auldric_marketing_auth_session_actor (
      session_id TEXT NOT NULL PRIMARY KEY,
      generation TEXT NOT NULL,
      signed_carrier TEXT NOT NULL
    ) STRICT
  `,
} as const;

const expectedTables = Object.keys(tableDefinitions).toSorted() as ReadonlyArray<
  keyof typeof tableDefinitions
>;
const expectedTableSql = Object.fromEntries(
  expectedTables.map((table) => [table, normalizeSql(tableDefinitions[table])]),
) as Record<keyof typeof tableDefinitions, string>;
const expectedSchemaObjects = [
  {
    type: "index",
    name: "sqlite_autoindex_auldric_marketing_auth_schema_1",
    tableName: "auldric_marketing_auth_schema",
    sql: null,
  },
  {
    type: "index",
    name: "sqlite_autoindex_auldric_marketing_auth_session_actor_1",
    tableName: "auldric_marketing_auth_session_actor",
    sql: null,
  },
  ...expectedTables.map((table) => ({
    type: "table",
    name: table,
    tableName: table,
    sql: expectedTableSql[table],
  })),
].toSorted((left, right) =>
  left.type === right.type
    ? left.name.localeCompare(right.name)
    : left.type.localeCompare(right.type),
);
const SCHEMA_FINGERPRINT = `sha256:${NodeCrypto.createHash("sha256")
  .update(expectedTables.map((table) => expectedTableSql[table]).join("\n"))
  .digest("hex")}`;

const expectedColumns = {
  auldric_marketing_auth_schema: [
    ["namespace", "TEXT", 1, 1],
    ["version", "INTEGER", 1, 0],
    ["schema_fingerprint", "TEXT", 1, 0],
  ],
  auldric_marketing_auth_cloud_link: [
    ["singleton", "INTEGER", 1, 1],
    ["generation", "TEXT", 1, 0],
    ["issuer", "TEXT", 1, 0],
    ["subject", "TEXT", 1, 0],
    ["signed_carrier", "TEXT", 1, 0],
  ],
  auldric_marketing_auth_session_actor: [
    ["session_id", "TEXT", 1, 1],
    ["generation", "TEXT", 1, 0],
    ["signed_carrier", "TEXT", 1, 0],
  ],
} as const;

const SchemaObjectRow = Schema.Struct({
  type: Schema.String,
  name: Schema.String,
  tableName: Schema.String,
  sql: Schema.NullOr(Schema.String),
});
const SchemaColumnRow = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  notnull: Schema.Number,
  pk: Schema.Number,
});
const SchemaLedgerRow = Schema.Struct({
  namespace: Schema.String,
  version: Schema.Number,
  schemaFingerprint: Schema.String,
});
const StoredCloudLink = Schema.Struct({
  generation: Schema.String,
  issuer: Schema.String,
  subject: Schema.String,
  signedCarrier: Schema.String,
});
const StoredSessionActor = Schema.Struct({
  generation: Schema.String,
  signedCarrier: Schema.String,
});

const decodeSchemaObjects = Schema.decodeUnknownSync(Schema.Array(SchemaObjectRow));
const decodeSchemaColumns = Schema.decodeUnknownSync(Schema.Array(SchemaColumnRow));
const decodeSchemaLedger = Schema.decodeUnknownSync(Schema.Array(SchemaLedgerRow));
const decodeCloudLinks = Schema.decodeUnknownSync(Schema.Array(StoredCloudLink));
const decodeSessionActors = Schema.decodeUnknownSync(Schema.Array(StoredSessionActor));

export class ActorProvenanceUnavailableError extends Schema.TaggedErrorClass<ActorProvenanceUnavailableError>()(
  "ActorProvenanceUnavailableError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Marketing actor provenance is unavailable.";
  }
}

export class ActorProvenanceInvalidError extends Schema.TaggedErrorClass<ActorProvenanceInvalidError>()(
  "ActorProvenanceInvalidError",
  {},
) {
  override get message(): string {
    return "Marketing actor provenance is invalid or no longer current.";
  }
}

export type ActorProvenanceError = ActorProvenanceUnavailableError | ActorProvenanceInvalidError;

export class AuldricConnectActorProvenance extends Context.Service<
  AuldricConnectActorProvenance,
  {
    readonly stateRoot: string;
    readonly databasePath: string;
    readonly establishLink: (
      identity: ConnectCloudUserIdentity,
    ) => Effect.Effect<void, ActorProvenanceError>;
    readonly invalidateLink: Effect.Effect<void, ActorProvenanceError>;
    readonly issueCarrier: (
      identity: ConnectCloudUserIdentity,
    ) => Effect.Effect<string, ActorProvenanceError>;
    readonly withActiveCarrier: <A, E, R>(
      identity: ConnectCloudUserIdentity,
      use: (signedCarrier: string) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | ActorProvenanceError, R>;
    readonly bindSession: <A, E, R>(input: {
      readonly sessionId: AuthSessionId;
      readonly signedCarrier: string;
      readonly createNativeSession: Effect.Effect<A, E, R>;
      readonly rollbackNativeSession: Effect.Effect<unknown, never, R>;
    }) => Effect.Effect<
      { readonly value: A; readonly actor: EnvironmentVerifiedActor },
      E | ActorProvenanceError,
      R
    >;
    readonly resolve: (
      sessionId: AuthSessionId,
    ) => Effect.Effect<Option.Option<EnvironmentVerifiedActor>, ActorProvenanceError>;
    readonly deleteSessions: (
      sessionIds: ReadonlyArray<AuthSessionId>,
    ) => Effect.Effect<void, never>;
  }
>()("t3/auth/AuldricConnectActorProvenance") {}

const toActor = (carrier: ConnectCloudActorCarrier): EnvironmentVerifiedActor => ({
  source: "t3-connect",
  assurance: "relay-signed-dpop",
  issuer: carrier.issuer,
  subject: carrier.subject,
});

const normalizeIdentity = (identity: ConnectCloudUserIdentity): ConnectCloudUserIdentity | null => {
  const issuer = normalizeConnectCloudIssuer(identity.issuer);
  return issuer !== null &&
    identity.subject.length > 0 &&
    identity.subject.trim() === identity.subject
    ? { issuer, subject: identity.subject }
    : null;
};

const mapStoreCause = (cause: unknown): ActorProvenanceError =>
  Schema.is(ActorProvenanceInvalidError)(cause) || Schema.is(ActorProvenanceUnavailableError)(cause)
    ? cause
    : Schema.is(AuldricMarketingStateRoot.AuldricMarketingStateRootInvalidError)(cause)
      ? new ActorProvenanceInvalidError({})
      : Schema.isSchemaError(cause)
        ? new ActorProvenanceInvalidError({})
        : new ActorProvenanceUnavailableError({ cause });

function withTransaction<A>(database: NodeSqlite.DatabaseSync, operation: () => A): A {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    database.exec("COMMIT");
    return result;
  } catch (cause) {
    try {
      database.exec("ROLLBACK");
    } catch {
      // The original failure remains authoritative.
    }
    throw cause;
  }
}

function validateSchema(database: NodeSqlite.DatabaseSync): void {
  const schemaObjects = decodeSchemaObjects(
    database
      .prepare(`
        SELECT
          type,
          name,
          tbl_name AS tableName,
          sql
        FROM sqlite_schema
        WHERE (
            name LIKE '${AUTH_SCHEMA_PREFIX}%'
            OR tbl_name LIKE '${AUTH_SCHEMA_PREFIX}%'
          )
        ORDER BY type, name
      `)
      .all(),
  );
  if (
    schemaObjects.length !== expectedSchemaObjects.length ||
    schemaObjects.some((object, index) => {
      const expected = expectedSchemaObjects[index];
      return (
        expected === undefined ||
        object.type !== expected.type ||
        object.name !== expected.name ||
        object.tableName !== expected.tableName ||
        (object.sql === null ? null : normalizeSql(object.sql)) !== expected.sql
      );
    })
  ) {
    throw new ActorProvenanceInvalidError({});
  }

  for (const table of expectedTables) {
    const columns = decodeSchemaColumns(database.prepare(`PRAGMA table_info(${table})`).all());
    const expected = expectedColumns[table];
    if (
      columns.length !== expected.length ||
      columns.some((column, index) => {
        const expectedColumn = expected[index];
        return (
          expectedColumn === undefined ||
          column.name !== expectedColumn[0] ||
          column.type.toUpperCase() !== expectedColumn[1] ||
          column.notnull !== expectedColumn[2] ||
          column.pk !== expectedColumn[3]
        );
      })
    ) {
      throw new ActorProvenanceInvalidError({});
    }
  }

  const ledger = decodeSchemaLedger(
    database
      .prepare(`
        SELECT
          namespace,
          version,
          schema_fingerprint AS schemaFingerprint
        FROM auldric_marketing_auth_schema
      `)
      .all(),
  );
  if (
    ledger.length !== 1 ||
    ledger[0]?.namespace !== SCHEMA_NAMESPACE ||
    ledger[0]?.version !== SCHEMA_VERSION ||
    ledger[0]?.schemaFingerprint !== SCHEMA_FINGERPRINT
  ) {
    throw new ActorProvenanceInvalidError({});
  }
}

function initializeSchema(database: NodeSqlite.DatabaseSync): void {
  const existingObjects = database
    .prepare(`
      SELECT name
      FROM sqlite_schema
      WHERE (
          name LIKE '${AUTH_SCHEMA_PREFIX}%'
          OR tbl_name LIKE '${AUTH_SCHEMA_PREFIX}%'
        )
    `)
    .all();
  if (existingObjects.length > 0) {
    validateSchema(database);
    database.exec("PRAGMA journal_mode = WAL;");
    return;
  }
  database.exec("PRAGMA journal_mode = WAL;");
  withTransaction(database, () => {
    for (const table of expectedTables) {
      database.exec(tableDefinitions[table].replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS"));
    }
    database
      .prepare(`
        INSERT INTO auldric_marketing_auth_schema (
          namespace,
          version,
          schema_fingerprint
        ) VALUES (?, ?, ?)
        ON CONFLICT (namespace) DO NOTHING
      `)
      .run(SCHEMA_NAMESPACE, SCHEMA_VERSION, SCHEMA_FINGERPRINT);
  });
  validateSchema(database);
}

function disabledService(input: {
  readonly stateRoot: string;
  readonly databasePath: string;
  readonly cause: ActorProvenanceError;
}): AuldricConnectActorProvenance["Service"] {
  const unavailable = <A>() => Effect.fail(input.cause) as Effect.Effect<A, ActorProvenanceError>;
  return AuldricConnectActorProvenance.of({
    stateRoot: input.stateRoot,
    databasePath: input.databasePath,
    establishLink: unavailable,
    invalidateLink: unavailable(),
    issueCarrier: unavailable,
    withActiveCarrier: () => unavailable(),
    bindSession: () => unavailable(),
    resolve: unavailable,
    deleteSessions: () => Effect.void,
  });
}

const stateRootCoordinators = new Map<string, Semaphore.Semaphore>();

function stateRootCoordinator(stateRoot: string): Semaphore.Semaphore {
  const existing = stateRootCoordinators.get(stateRoot);
  if (existing !== undefined) return existing;
  const coordinator = Semaphore.makeUnsafe(1);
  stateRootCoordinators.set(stateRoot, coordinator);
  return coordinator;
}

function secureSidecarFiles(databasePath: string): void {
  for (const path of [databasePath, `${databasePath}-wal`, `${databasePath}-shm`]) {
    if (NodeFS.existsSync(path)) NodeFS.chmodSync(path, 0o600);
  }
}

function withSidecar<A>(
  databasePath: string,
  operation: (database: NodeSqlite.DatabaseSync) => A,
): A {
  if (!NodeFS.existsSync(databasePath)) {
    NodeFS.closeSync(NodeFS.openSync(databasePath, "wx", 0o600));
  }
  const database = new NodeSqlite.DatabaseSync(databasePath);
  try {
    database.exec("PRAGMA synchronous = FULL;");
    const result = operation(database);
    secureSidecarFiles(databasePath);
    return result;
  } finally {
    database.close();
    secureSidecarFiles(databasePath);
  }
}

function prepareSidecarPath(
  config: ServerConfig.ServerConfig["Service"],
  stateRoot: string,
): {
  readonly stateRoot: string;
  readonly databasePath: string;
} {
  const databasePath = NodePath.resolve(stateRoot, SIDECAR_FILENAME);
  if (!databasePath.startsWith(`${stateRoot}${NodePath.sep}`)) {
    throw new ActorProvenanceInvalidError({});
  }
  if (NodeFS.existsSync(databasePath) && NodeFS.lstatSync(databasePath).isSymbolicLink()) {
    throw new ActorProvenanceInvalidError({});
  }
  const protectedT3Paths = [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`]
    .filter(NodeFS.existsSync)
    .map((path) => NodeFS.realpathSync(path));
  const sidecarStat = NodeFS.existsSync(databasePath) ? NodeFS.statSync(databasePath) : undefined;
  const aliasesProtectedT3File =
    sidecarStat !== undefined &&
    [config.dbPath, `${config.dbPath}-wal`, `${config.dbPath}-shm`]
      .filter(NodeFS.existsSync)
      .map((path) => NodeFS.statSync(path))
      .some((stat) => stat.dev === sidecarStat.dev && stat.ino === sidecarStat.ino);
  if (
    NodeFS.existsSync(databasePath) &&
    (protectedT3Paths.includes(NodeFS.realpathSync(databasePath)) || aliasesProtectedT3File)
  ) {
    throw new ActorProvenanceInvalidError({});
  }
  return { stateRoot, databasePath };
}

function loadActiveLink(
  database: NodeSqlite.DatabaseSync,
): Option.Option<typeof StoredCloudLink.Type> {
  const rows = decodeCloudLinks(
    database
      .prepare(`
        SELECT
          generation,
          issuer,
          subject,
          signed_carrier AS signedCarrier
        FROM auldric_marketing_auth_cloud_link
        WHERE singleton = 1
      `)
      .all(),
  );
  if (rows.length > 1) throw new ActorProvenanceInvalidError({});
  return Option.fromNullishOr(rows[0]);
}

function decodeCurrentCarrier(
  database: NodeSqlite.DatabaseSync,
  signedCarrier: string,
  secret: Uint8Array,
): ConnectCloudActorCarrier {
  const carrier = verifyConnectCloudUserSessionSubject(signedCarrier, secret);
  if (carrier === null) throw new ActorProvenanceInvalidError({});
  const active = loadActiveLink(database);
  if (
    Option.isNone(active) ||
    active.value.signedCarrier !== signedCarrier ||
    active.value.generation !== carrier.linkGeneration ||
    active.value.issuer !== carrier.issuer ||
    active.value.subject !== carrier.subject
  ) {
    throw new ActorProvenanceInvalidError({});
  }
  return carrier;
}

export const make = Effect.gen(function* () {
  const nativeSql = yield* SqlClient.SqlClient;
  const crypto = yield* Crypto.Crypto;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const config = yield* ServerConfig.ServerConfig;
  const marketingStateRoot = yield* AuldricMarketingStateRoot.AuldricMarketingStateRoot;
  const fallbackStateRoot = marketingStateRoot.requestedPath;

  const prepared = yield* marketingStateRoot.resolve.pipe(
    Effect.flatMap((stateRoot) =>
      Effect.try({
        try: () => prepareSidecarPath(config, stateRoot),
        catch: mapStoreCause,
      }),
    ),
    Effect.mapError(mapStoreCause),
    Effect.result,
  );
  if (Result.isFailure(prepared)) {
    const databasePath = NodePath.join(fallbackStateRoot, SIDECAR_FILENAME);
    yield* Effect.logWarning("Disabled Auldric Marketing actor provenance.", {
      cause: prepared.failure,
    });
    return disabledService({
      stateRoot: fallbackStateRoot,
      databasePath,
      cause: prepared.failure,
    });
  }
  const { stateRoot, databasePath } = prepared.success;
  const lifecycle = stateRootCoordinator(stateRoot);

  const latestNativeMigration = migrationManifest.at(-1);
  const nativeReady = yield* nativeSql<{
    readonly migrationId: number;
    readonly name: string;
  }>`
    SELECT migration_id AS "migrationId", name
    FROM effect_sql_migrations
    ORDER BY migration_id DESC
    LIMIT 1
  `.pipe(
    Effect.map(
      (rows) =>
        latestNativeMigration !== undefined &&
        rows[0]?.migrationId === latestNativeMigration[0] &&
        rows[0]?.name === latestNativeMigration[1],
    ),
    Effect.orElseSucceed(() => false),
  );
  if (!nativeReady) {
    const cause = new ActorProvenanceInvalidError({});
    yield* Effect.logWarning("Marketing actor sidecar waited for native migrations.", { cause });
    return disabledService({ stateRoot, databasePath, cause });
  }

  const initialized = yield* lifecycle
    .withPermits(1)(
      Effect.try({
        try: () => withSidecar(databasePath, initializeSchema),
        catch: mapStoreCause,
      }),
    )
    .pipe(Effect.result);
  if (Result.isFailure(initialized)) {
    yield* Effect.logWarning("Disabled Auldric Marketing actor provenance.", {
      cause: initialized.failure,
    });
    return disabledService({ stateRoot, databasePath, cause: initialized.failure });
  }

  const signingSecret = () =>
    secrets
      .getOrCreateRandom(CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME, 32)
      .pipe(Effect.mapError((cause) => new ActorProvenanceUnavailableError({ cause })));

  const establishLink: AuldricConnectActorProvenance["Service"]["establishLink"] = (identity) =>
    lifecycle.withPermits(1)(
      Effect.gen(function* () {
        const normalized = normalizeIdentity(identity);
        if (normalized === null) return yield* new ActorProvenanceInvalidError({});
        const secret = yield* signingSecret();
        const generation = yield* crypto.randomUUIDv4.pipe(
          Effect.mapError((cause) => new ActorProvenanceUnavailableError({ cause })),
        );
        yield* Effect.try({
          try: () =>
            withSidecar(databasePath, (database) => {
              validateSchema(database);
              const signedCarrier = signConnectCloudUserSessionSubject(
                { ...normalized, linkGeneration: generation },
                secret,
              );
              withTransaction(database, () => {
                database.prepare("DELETE FROM auldric_marketing_auth_session_actor").run();
                database
                  .prepare(`
                    INSERT INTO auldric_marketing_auth_cloud_link (
                      singleton, generation, issuer, subject, signed_carrier
                    ) VALUES (1, ?, ?, ?, ?)
                    ON CONFLICT (singleton) DO UPDATE SET
                      generation = excluded.generation,
                      issuer = excluded.issuer,
                      subject = excluded.subject,
                      signed_carrier = excluded.signed_carrier
                  `)
                  .run(generation, normalized.issuer, normalized.subject, signedCarrier);
              });
            }),
          catch: mapStoreCause,
        });
      }),
    );

  const invalidateLink: AuldricConnectActorProvenance["Service"]["invalidateLink"] =
    lifecycle.withPermits(1)(
      Effect.try({
        try: () =>
          withSidecar(databasePath, (database) => {
            validateSchema(database);
            withTransaction(database, () => {
              database.prepare("DELETE FROM auldric_marketing_auth_cloud_link").run();
              database.prepare("DELETE FROM auldric_marketing_auth_session_actor").run();
            });
          }),
        catch: mapStoreCause,
      }),
    );

  const withActiveCarrier: AuldricConnectActorProvenance["Service"]["withActiveCarrier"] = (
    identity,
    use,
  ) =>
    lifecycle.withPermits(1)(
      Effect.gen(function* () {
        const normalized = normalizeIdentity(identity);
        if (normalized === null) return yield* new ActorProvenanceInvalidError({});
        const secret = yield* signingSecret();
        const signedCarrier = yield* Effect.try({
          try: () =>
            withSidecar(databasePath, (database) => {
              validateSchema(database);
              const active = loadActiveLink(database);
              if (
                Option.isNone(active) ||
                active.value.issuer !== normalized.issuer ||
                active.value.subject !== normalized.subject
              ) {
                throw new ActorProvenanceInvalidError({});
              }
              decodeCurrentCarrier(database, active.value.signedCarrier, secret);
              return active.value.signedCarrier;
            }),
          catch: mapStoreCause,
        });
        return yield* use(signedCarrier);
      }),
    );

  const issueCarrier: AuldricConnectActorProvenance["Service"]["issueCarrier"] = (identity) =>
    withActiveCarrier(identity, Effect.succeed);

  const bindSession: AuldricConnectActorProvenance["Service"]["bindSession"] = (input) =>
    lifecycle.withPermits(1)(
      Effect.gen(function* () {
        const secret = yield* signingSecret();
        const carrier = yield* Effect.try({
          try: () =>
            withSidecar(databasePath, (database) => {
              validateSchema(database);
              return decodeCurrentCarrier(database, input.signedCarrier, secret);
            }),
          catch: mapStoreCause,
        });
        const value = yield* input.createNativeSession;
        yield* Effect.try({
          try: () =>
            withSidecar(databasePath, (database) => {
              validateSchema(database);
              decodeCurrentCarrier(database, input.signedCarrier, secret);
              database
                .prepare(`
                  INSERT INTO auldric_marketing_auth_session_actor (
                    session_id, generation, signed_carrier
                  ) VALUES (?, ?, ?)
                `)
                .run(input.sessionId, carrier.linkGeneration, input.signedCarrier);
            }),
          catch: mapStoreCause,
        }).pipe(
          Effect.catch((cause) =>
            input.rollbackNativeSession.pipe(Effect.andThen(Effect.fail(cause))),
          ),
        );
        return { value, actor: toActor(carrier) };
      }),
    );

  const resolve: AuldricConnectActorProvenance["Service"]["resolve"] = (sessionId) =>
    lifecycle.withPermits(1)(
      Effect.gen(function* () {
        const secret = yield* signingSecret();
        return yield* Effect.try({
          try: () =>
            withSidecar(databasePath, (database) => {
              validateSchema(database);
              const rows = decodeSessionActors(
                database
                  .prepare(`
                    SELECT generation, signed_carrier AS signedCarrier
                    FROM auldric_marketing_auth_session_actor
                    WHERE session_id = ?
                  `)
                  .all(sessionId),
              );
              if (rows.length !== 1) return Option.none<EnvironmentVerifiedActor>();
              const row = rows[0]!;
              const carrier = decodeCurrentCarrier(database, row.signedCarrier, secret);
              if (row.generation !== carrier.linkGeneration) {
                throw new ActorProvenanceInvalidError({});
              }
              return Option.some(toActor(carrier));
            }),
          catch: mapStoreCause,
        });
      }),
    );

  const deleteSessions: AuldricConnectActorProvenance["Service"]["deleteSessions"] = (sessionIds) =>
    lifecycle.withPermits(1)(
      Effect.try({
        try: () =>
          withSidecar(databasePath, (database) => {
            validateSchema(database);
            const statement = database.prepare(
              "DELETE FROM auldric_marketing_auth_session_actor WHERE session_id = ?",
            );
            for (const sessionId of sessionIds) statement.run(sessionId);
          }),
        catch: mapStoreCause,
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not remove stale Marketing actor provenance.", { cause }),
        ),
      ),
    );

  return AuldricConnectActorProvenance.of({
    stateRoot,
    databasePath,
    establishLink,
    invalidateLink,
    issueCarrier,
    withActiveCarrier,
    bindSession,
    resolve,
    deleteSessions,
  });
});

export const layer = Layer.effect(AuldricConnectActorProvenance, make).pipe(
  Layer.provideMerge(AuldricMarketingStateRoot.layer),
);
