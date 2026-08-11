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
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SynchronizedRef from "effect/SynchronizedRef";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import {
  AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET,
  CLOUD_LINKED_USER_ID,
  CLOUD_MINT_PUBLIC_KEY,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_ISSUER_SECRET,
  RELAY_URL_SECRET,
} from "../cloud/config.ts";
import { migrationManifest } from "../persistence/Migrations.ts";
import {
  decodeAuldricConnectLinkEpoch,
  matchesAuldricConnectLinkEpoch,
  normalizeAuldricConnectNativeLinkMaterial,
  type NormalizedAuldricConnectNativeLinkMaterial,
} from "./AuldricConnectLinkState.ts";
import * as AuldricMarketingStateRoot from "./AuldricMarketingStateRoot.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import {
  CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME,
  signConnectCloudUserSessionSubject,
  verifyConnectCloudUserSessionSubject,
} from "./utils.ts";

const SCHEMA_NAMESPACE = "auldric-marketing-connect-actor";
const SCHEMA_VERSION = 2;
const SIDECAR_FILENAME = "auth-provenance.sqlite";
const AUTH_SCHEMA_PREFIX = "auldric_marketing_auth_";

const normalizeSql = (value: string) =>
  value
    .replace(/\s+/gu, " ")
    .replace(/\s*([(),=])\s*/gu, "$1")
    .trim()
    .toLowerCase();

const legacyTableDefinitions = {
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

const tableDefinitions = {
  auldric_marketing_auth_schema: `
    CREATE TABLE auldric_marketing_auth_schema (
      namespace TEXT NOT NULL PRIMARY KEY,
      version INTEGER NOT NULL,
      schema_fingerprint TEXT NOT NULL,
      CHECK (namespace = 'auldric-marketing-connect-actor'),
      CHECK (version = 2)
    ) STRICT
  `,
  auldric_marketing_auth_cloud_link: `
    CREATE TABLE auldric_marketing_auth_cloud_link (
      singleton INTEGER NOT NULL PRIMARY KEY,
      generation TEXT NOT NULL,
      relay_url TEXT NOT NULL,
      issuer TEXT NOT NULL,
      native_fingerprint TEXT NOT NULL,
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
type AuthTableDefinitions = Record<(typeof expectedTables)[number], string>;

const normalizedTableSql = (definitions: AuthTableDefinitions) =>
  Object.fromEntries(
    expectedTables.map((table) => [table, normalizeSql(definitions[table])]),
  ) as Record<(typeof expectedTables)[number], string>;

const expectedSchemaObjectsFor = (definitions: AuthTableDefinitions) => {
  const tableSql = normalizedTableSql(definitions);
  return [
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
      sql: tableSql[table],
    })),
  ].toSorted((left, right) =>
    left.type === right.type
      ? left.name.localeCompare(right.name)
      : left.type.localeCompare(right.type),
  );
};

const schemaFingerprintFor = (definitions: AuthTableDefinitions) => {
  const tableSql = normalizedTableSql(definitions);
  return `sha256:${NodeCrypto.createHash("sha256")
    .update(expectedTables.map((table) => tableSql[table]).join("\n"))
    .digest("hex")}`;
};

const expectedSchemaObjects = expectedSchemaObjectsFor(tableDefinitions);
const legacyExpectedSchemaObjects = expectedSchemaObjectsFor(legacyTableDefinitions);
const SCHEMA_FINGERPRINT = schemaFingerprintFor(tableDefinitions);
const LEGACY_SCHEMA_FINGERPRINT = schemaFingerprintFor(legacyTableDefinitions);

const expectedColumns = {
  auldric_marketing_auth_schema: [
    ["namespace", "TEXT", 1, 1],
    ["version", "INTEGER", 1, 0],
    ["schema_fingerprint", "TEXT", 1, 0],
  ],
  auldric_marketing_auth_cloud_link: [
    ["singleton", "INTEGER", 1, 1],
    ["generation", "TEXT", 1, 0],
    ["relay_url", "TEXT", 1, 0],
    ["issuer", "TEXT", 1, 0],
    ["native_fingerprint", "TEXT", 1, 0],
  ],
  auldric_marketing_auth_session_actor: [
    ["session_id", "TEXT", 1, 1],
    ["generation", "TEXT", 1, 0],
    ["signed_carrier", "TEXT", 1, 0],
  ],
} as const;

const legacyExpectedColumns = {
  ...expectedColumns,
  auldric_marketing_auth_cloud_link: [
    ["singleton", "INTEGER", 1, 1],
    ["generation", "TEXT", 1, 0],
    ["issuer", "TEXT", 1, 0],
    ["subject", "TEXT", 1, 0],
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
  relayUrl: Schema.String,
  issuer: Schema.String,
  nativeFingerprint: Schema.String,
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
    readonly establishLink: Effect.Effect<void, ActorProvenanceError>;
    readonly invalidateLink: Effect.Effect<void, ActorProvenanceError>;
    readonly hasHealthyActiveLink: Effect.Effect<boolean>;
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

const isActorProvenanceInvalidError = Schema.is(ActorProvenanceInvalidError);
const isActorProvenanceUnavailableError = Schema.is(ActorProvenanceUnavailableError);
export const isActorProvenanceError = (cause: unknown): cause is ActorProvenanceError =>
  isActorProvenanceInvalidError(cause) || isActorProvenanceUnavailableError(cause);
const isAuldricMarketingStateRootInvalidError = Schema.is(
  AuldricMarketingStateRoot.AuldricMarketingStateRootInvalidError,
);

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
  isActorProvenanceInvalidError(cause) || isActorProvenanceUnavailableError(cause)
    ? cause
    : isAuldricMarketingStateRootInvalidError(cause)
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

function validateSchemaLayout(
  database: NodeSqlite.DatabaseSync,
  input: {
    readonly version: number;
    readonly fingerprint: string;
    readonly schemaObjects: ReturnType<typeof expectedSchemaObjectsFor>;
    readonly columns: typeof expectedColumns | typeof legacyExpectedColumns;
  },
): void {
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
    schemaObjects.length !== input.schemaObjects.length ||
    schemaObjects.some((object, index) => {
      const expected = input.schemaObjects[index];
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
    const expected = input.columns[table];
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
    ledger[0]?.version !== input.version ||
    ledger[0]?.schemaFingerprint !== input.fingerprint
  ) {
    throw new ActorProvenanceInvalidError({});
  }
}

function validateSchema(database: NodeSqlite.DatabaseSync): void {
  validateSchemaLayout(database, {
    version: SCHEMA_VERSION,
    fingerprint: SCHEMA_FINGERPRINT,
    schemaObjects: expectedSchemaObjects,
    columns: expectedColumns,
  });
}

function validateLegacySchema(database: NodeSqlite.DatabaseSync): void {
  validateSchemaLayout(database, {
    version: 1,
    fingerprint: LEGACY_SCHEMA_FINGERPRINT,
    schemaObjects: legacyExpectedSchemaObjects,
    columns: legacyExpectedColumns,
  });
}

function isExactLegacySchema(database: NodeSqlite.DatabaseSync): boolean {
  try {
    validateLegacySchema(database);
    return true;
  } catch (cause) {
    if (isActorProvenanceInvalidError(cause) || Schema.isSchemaError(cause)) return false;
    throw cause;
  }
}

function createCurrentSchema(database: NodeSqlite.DatabaseSync): void {
  for (const table of expectedTables) database.exec(tableDefinitions[table]);
  database
    .prepare(`
      INSERT INTO auldric_marketing_auth_schema (
        namespace,
        version,
        schema_fingerprint
      ) VALUES (?, ?, ?)
    `)
    .run(SCHEMA_NAMESPACE, SCHEMA_VERSION, SCHEMA_FINGERPRINT);
}

function migrateLegacySchema(database: NodeSqlite.DatabaseSync): void {
  withTransaction(database, () => {
    database.exec("DROP TABLE auldric_marketing_auth_session_actor");
    database.exec("DROP TABLE auldric_marketing_auth_cloud_link");
    database.exec("DROP TABLE auldric_marketing_auth_schema");
    createCurrentSchema(database);
  });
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
    try {
      validateSchema(database);
    } catch (cause) {
      if (!isExactLegacySchema(database)) throw cause;
      migrateLegacySchema(database);
      validateSchema(database);
    }
    database.exec("PRAGMA journal_mode = WAL;");
    return;
  }
  database.exec("PRAGMA journal_mode = WAL;");
  withTransaction(database, () => createCurrentSchema(database));
  validateSchema(database);
}

const stateRootCoordinators = new Map<string, Semaphore.Semaphore>();

function stateRootCoordinator(stateRoot: string): Semaphore.Semaphore {
  const existing = stateRootCoordinators.get(stateRoot);
  if (existing !== undefined) return existing;
  const coordinator = Semaphore.makeUnsafe(1);
  stateRootCoordinators.set(stateRoot, coordinator);
  return coordinator;
}

const sidecarFileSet = (databasePath: string): ReadonlyArray<string> => [
  databasePath,
  `${databasePath}-wal`,
  `${databasePath}-shm`,
];

const sidecarPathEntry = (path: string): NodeFS.Stats | undefined =>
  NodeFS.lstatSync(path, { throwIfNoEntry: false });

const hasAnySidecarFile = (databasePath: string): Effect.Effect<boolean, ActorProvenanceError> =>
  Effect.try({
    try: () => sidecarFileSet(databasePath).some((path) => sidecarPathEntry(path) !== undefined),
    catch: mapStoreCause,
  });

function secureSidecarFiles(databasePath: string): void {
  for (const path of sidecarFileSet(databasePath)) {
    const stat = sidecarPathEntry(path);
    if (stat === undefined) continue;
    if (stat.isSymbolicLink() || !stat.isFile()) throw new ActorProvenanceInvalidError({});
    NodeFS.chmodSync(path, 0o600);
  }
}

function withSidecar<A>(
  config: ServerConfig.ServerConfig["Service"],
  stateRoot: string,
  databasePath: string,
  operation: (database: NodeSqlite.DatabaseSync) => A,
): A {
  const prepared = prepareSidecarPath(config, stateRoot);
  if (prepared.databasePath !== databasePath) throw new ActorProvenanceInvalidError({});
  const databaseStat = sidecarPathEntry(databasePath);
  if (databaseStat !== undefined && (databaseStat.isSymbolicLink() || !databaseStat.isFile())) {
    throw new ActorProvenanceInvalidError({});
  }
  if (databaseStat === undefined) {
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
  const sidecarPaths = sidecarFileSet(databasePath);
  if (
    sidecarPathEntry(databasePath) === undefined &&
    sidecarPaths.slice(1).some((path) => sidecarPathEntry(path) !== undefined)
  ) {
    throw new ActorProvenanceInvalidError({});
  }
  const protectedT3Paths = sidecarFileSet(config.dbPath).filter(NodeFS.existsSync);
  const protectedT3RealPaths = new Set(protectedT3Paths.map((path) => NodeFS.realpathSync(path)));
  const protectedT3Stats = protectedT3Paths.map((path) => NodeFS.statSync(path));
  for (const sidecarPath of sidecarPaths.filter((path) => sidecarPathEntry(path) !== undefined)) {
    const sidecarStat = sidecarPathEntry(sidecarPath);
    if (sidecarStat === undefined || sidecarStat.isSymbolicLink() || !sidecarStat.isFile()) {
      throw new ActorProvenanceInvalidError({});
    }
    if (
      protectedT3RealPaths.has(NodeFS.realpathSync(sidecarPath)) ||
      protectedT3Stats.some((stat) => stat.dev === sidecarStat.dev && stat.ino === sidecarStat.ino)
    ) {
      throw new ActorProvenanceInvalidError({});
    }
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
          relay_url AS relayUrl,
          issuer,
          native_fingerprint AS nativeFingerprint
        FROM auldric_marketing_auth_cloud_link
        WHERE singleton = 1
      `)
      .all(),
  );
  if (rows.length > 1) throw new ActorProvenanceInvalidError({});
  return Option.fromNullishOr(rows[0]);
}

interface CurrentNativeLink {
  readonly generation: string;
  readonly fingerprint: string;
  readonly material: NormalizedAuldricConnectNativeLinkMaterial;
}

function assertActiveNativeLink(
  database: NodeSqlite.DatabaseSync,
  nativeLink: CurrentNativeLink,
): typeof StoredCloudLink.Type {
  const active = loadActiveLink(database);
  if (
    Option.isNone(active) ||
    active.value.generation !== nativeLink.generation ||
    active.value.nativeFingerprint !== nativeLink.fingerprint ||
    active.value.relayUrl !== nativeLink.material.relayUrl ||
    active.value.issuer !== nativeLink.material.relayIssuer
  ) {
    throw new ActorProvenanceInvalidError({});
  }
  return active.value;
}

function decodeCurrentCarrier(
  database: NodeSqlite.DatabaseSync,
  signedCarrier: string,
  secret: Uint8Array,
  nativeLink: CurrentNativeLink,
): ConnectCloudActorCarrier {
  const carrier = verifyConnectCloudUserSessionSubject(signedCarrier, secret);
  if (carrier === null) throw new ActorProvenanceInvalidError({});
  const active = assertActiveNativeLink(database, nativeLink);
  if (active.generation !== carrier.linkGeneration || active.issuer !== carrier.issuer) {
    throw new ActorProvenanceInvalidError({});
  }
  return carrier;
}

export const make = Effect.gen(function* () {
  const nativeSql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const config = yield* ServerConfig.ServerConfig;
  const marketingStateRoot = yield* AuldricMarketingStateRoot.AuldricMarketingStateRoot;
  const fallbackStateRoot = marketingStateRoot.requestedPath;
  const fallbackDatabasePath = NodePath.join(fallbackStateRoot, SIDECAR_FILENAME);
  const lifecycle = stateRootCoordinator(fallbackStateRoot);

  const initialize = Effect.gen(function* () {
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
      yield* Effect.logWarning("Auldric Marketing actor provenance is unavailable.", {
        cause: prepared.failure,
      });
      return yield* prepared.failure;
    }
    const { stateRoot, databasePath } = prepared.success;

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
      return yield* cause;
    }

    const initialized = yield* lifecycle
      .withPermits(1)(
        Effect.try({
          try: () => withSidecar(config, stateRoot, databasePath, initializeSchema),
          catch: mapStoreCause,
        }),
      )
      .pipe(Effect.result);
    if (Result.isFailure(initialized)) {
      yield* Effect.logWarning("Auldric Marketing actor provenance is unavailable.", {
        cause: initialized.failure,
      });
      return yield* initialized.failure;
    }

    const readSigningSecret = Effect.fn("AuldricConnectActorProvenance.readSigningSecret")(
      function* () {
        const secret = yield* secrets
          .get(CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME)
          .pipe(Effect.mapError(mapStoreCause));
        if (Option.isNone(secret) || secret.value.length !== 32) {
          return yield* new ActorProvenanceInvalidError({});
        }
        return secret.value;
      },
    );

    const ensureSigningSecret = Effect.fn("AuldricConnectActorProvenance.ensureSigningSecret")(
      function* () {
        const secret = yield* secrets
          .getOrCreateRandom(CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME, 32)
          .pipe(Effect.mapError(mapStoreCause));
        if (secret.length !== 32) return yield* new ActorProvenanceInvalidError({});
        return secret;
      },
    );

    const readCurrentNativeLink = Effect.fn("AuldricConnectActorProvenance.readNativeLink")(
      function* (): Effect.fn.Return<CurrentNativeLink, ActorProvenanceError> {
        const [
          relayUrl,
          relayIssuer,
          cloudUserId,
          environmentCredential,
          cloudMintPublicKey,
          epoch,
        ] = yield* Effect.all(
          [
            secrets.get(RELAY_URL_SECRET),
            secrets.get(RELAY_ISSUER_SECRET),
            secrets.get(CLOUD_LINKED_USER_ID),
            secrets.get(RELAY_ENVIRONMENT_CREDENTIAL_SECRET),
            secrets.get(CLOUD_MINT_PUBLIC_KEY),
            secrets.get(AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET),
          ],
          { concurrency: 6 },
        ).pipe(Effect.mapError(mapStoreCause));
        if (
          Option.isNone(relayUrl) ||
          Option.isNone(relayIssuer) ||
          Option.isNone(cloudUserId) ||
          Option.isNone(environmentCredential) ||
          Option.isNone(cloudMintPublicKey) ||
          Option.isNone(epoch)
        ) {
          return yield* new ActorProvenanceInvalidError({});
        }
        const decodedEpoch = decodeAuldricConnectLinkEpoch(epoch.value);
        const material = normalizeAuldricConnectNativeLinkMaterial({
          relayUrl: new TextDecoder().decode(relayUrl.value),
          relayIssuer: new TextDecoder().decode(relayIssuer.value),
          cloudUserId: new TextDecoder().decode(cloudUserId.value),
          environmentCredential: new TextDecoder().decode(environmentCredential.value),
          cloudMintPublicKey: new TextDecoder().decode(cloudMintPublicKey.value),
        });
        if (
          decodedEpoch === null ||
          material === null ||
          !matchesAuldricConnectLinkEpoch(decodedEpoch, material)
        ) {
          return yield* new ActorProvenanceInvalidError({});
        }
        return {
          generation: decodedEpoch.generation,
          fingerprint: decodedEpoch.fingerprint,
          material,
        };
      },
    );

    const establishLink: AuldricConnectActorProvenance["Service"]["establishLink"] =
      lifecycle.withPermits(1)(
        Effect.gen(function* () {
          yield* ensureSigningSecret();
          const nativeLink = yield* readCurrentNativeLink();
          yield* Effect.try({
            try: () =>
              withSidecar(config, stateRoot, databasePath, (database) => {
                initializeSchema(database);
                withTransaction(database, () => {
                  database.prepare("DELETE FROM auldric_marketing_auth_session_actor").run();
                  database
                    .prepare(`
                    INSERT INTO auldric_marketing_auth_cloud_link (
                      singleton, generation, relay_url, issuer, native_fingerprint
                    ) VALUES (1, ?, ?, ?, ?)
                    ON CONFLICT (singleton) DO UPDATE SET
                      generation = excluded.generation,
                      relay_url = excluded.relay_url,
                      issuer = excluded.issuer,
                      native_fingerprint = excluded.native_fingerprint
                  `)
                    .run(
                      nativeLink.generation,
                      nativeLink.material.relayUrl,
                      nativeLink.material.relayIssuer,
                      nativeLink.fingerprint,
                    );
                });
              }),
            catch: mapStoreCause,
          });
        }),
      );

    const hasHealthyActiveLink: AuldricConnectActorProvenance["Service"]["hasHealthyActiveLink"] =
      lifecycle
        .withPermits(1)(
          Effect.gen(function* () {
            if (!(yield* hasAnySidecarFile(databasePath))) return false;
            yield* readSigningSecret();
            const nativeLink = yield* readCurrentNativeLink();
            return yield* Effect.try({
              try: () =>
                withSidecar(config, stateRoot, databasePath, (database) => {
                  validateSchema(database);
                  assertActiveNativeLink(database, nativeLink);
                  return true;
                }),
              catch: mapStoreCause,
            });
          }),
        )
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Marketing actor link health could not be confirmed.", {
              cause,
            }).pipe(Effect.as(false)),
          ),
        );

    const invalidateLink: AuldricConnectActorProvenance["Service"]["invalidateLink"] =
      lifecycle.withPermits(1)(
        Effect.try({
          try: () =>
            withSidecar(config, stateRoot, databasePath, (database) => {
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
          const nativeLink = yield* readCurrentNativeLink();
          if (nativeLink.material.relayIssuer !== normalized.issuer) {
            return yield* new ActorProvenanceInvalidError({});
          }
          const secret = yield* readSigningSecret();
          const signedCarrier = yield* Effect.try({
            try: () =>
              withSidecar(config, stateRoot, databasePath, (database) => {
                validateSchema(database);
                const active = assertActiveNativeLink(database, nativeLink);
                const carrier = signConnectCloudUserSessionSubject(
                  { ...normalized, linkGeneration: active.generation },
                  secret,
                );
                decodeCurrentCarrier(database, carrier, secret, nativeLink);
                return carrier;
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
          const nativeLink = yield* readCurrentNativeLink();
          const secret = yield* readSigningSecret();
          const carrier = yield* Effect.try({
            try: () =>
              withSidecar(config, stateRoot, databasePath, (database) => {
                validateSchema(database);
                return decodeCurrentCarrier(database, input.signedCarrier, secret, nativeLink);
              }),
            catch: mapStoreCause,
          });
          const value = yield* input.createNativeSession;
          yield* Effect.gen(function* () {
            const currentNativeLink = yield* readCurrentNativeLink();
            if (
              currentNativeLink.generation !== nativeLink.generation ||
              currentNativeLink.fingerprint !== nativeLink.fingerprint
            ) {
              return yield* new ActorProvenanceInvalidError({});
            }
            yield* Effect.try({
              try: () =>
                withSidecar(config, stateRoot, databasePath, (database) => {
                  validateSchema(database);
                  decodeCurrentCarrier(database, input.signedCarrier, secret, currentNativeLink);
                  database
                    .prepare(`
                    INSERT INTO auldric_marketing_auth_session_actor (
                      session_id, generation, signed_carrier
                    ) VALUES (?, ?, ?)
                  `)
                    .run(input.sessionId, carrier.linkGeneration, input.signedCarrier);
                }),
              catch: mapStoreCause,
            });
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
          const nativeLink = yield* readCurrentNativeLink();
          const secret = yield* readSigningSecret();
          return yield* Effect.try({
            try: () =>
              withSidecar(config, stateRoot, databasePath, (database) => {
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
                const carrier = decodeCurrentCarrier(
                  database,
                  row.signedCarrier,
                  secret,
                  nativeLink,
                );
                if (row.generation !== carrier.linkGeneration) {
                  throw new ActorProvenanceInvalidError({});
                }
                return Option.some(toActor(carrier));
              }),
            catch: mapStoreCause,
          });
        }),
      );

    const deleteSessions: AuldricConnectActorProvenance["Service"]["deleteSessions"] = (
      sessionIds,
    ) =>
      lifecycle.withPermits(1)(
        Effect.try({
          try: () =>
            withSidecar(config, stateRoot, databasePath, (database) => {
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
      hasHealthyActiveLink,
      issueCarrier,
      withActiveCarrier,
      bindSession,
      resolve,
      deleteSessions,
    });
  });

  const initializedRef = yield* SynchronizedRef.make<
    Option.Option<AuldricConnectActorProvenance["Service"]>
  >(Option.none());
  const initialized = SynchronizedRef.modifyEffect(initializedRef, (current) =>
    Option.match(current, {
      onSome: (service) => Effect.succeed([service, current] as const),
      onNone: () =>
        initialize.pipe(Effect.map((service) => [service, Option.some(service)] as const)),
    }),
  );
  const establishLink: AuldricConnectActorProvenance["Service"]["establishLink"] = initialized.pipe(
    Effect.flatMap((service) => service.establishLink),
    Effect.catch((cause) =>
      Effect.all(
        [
          secrets.remove(CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME),
          secrets.remove(AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET),
        ],
        { concurrency: 2, discard: true },
      ).pipe(Effect.mapError(mapStoreCause), Effect.andThen(Effect.fail(cause))),
    ),
  );
  const invalidateLink: AuldricConnectActorProvenance["Service"]["invalidateLink"] = Effect.gen(
    function* () {
      yield* lifecycle.withPermits(1)(
        Effect.all(
          [
            secrets.remove(CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME),
            secrets.remove(AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET),
          ],
          { concurrency: 2, discard: true },
        ).pipe(Effect.mapError(mapStoreCause)),
      );
      const sidecarExists = yield* hasAnySidecarFile(fallbackDatabasePath).pipe(Effect.result);
      if (Result.isFailure(sidecarExists)) {
        yield* Effect.logWarning("Could not inspect the stale Marketing actor sidecar.", {
          cause: sidecarExists.failure,
        });
        return;
      }
      if (!sidecarExists.success) return;
      yield* initialized.pipe(
        Effect.flatMap((service) => service.invalidateLink),
        Effect.catch((cause) =>
          Effect.logWarning("Could not clear the stale Marketing actor sidecar.", { cause }),
        ),
      );
    },
  );
  const hasHealthyActiveLink: AuldricConnectActorProvenance["Service"]["hasHealthyActiveLink"] =
    initialized.pipe(
      Effect.flatMap((service) => service.hasHealthyActiveLink),
      Effect.catch((cause) =>
        Effect.logWarning("Marketing actor link health could not be confirmed.", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
  const issueCarrier: AuldricConnectActorProvenance["Service"]["issueCarrier"] = (identity) =>
    initialized.pipe(Effect.flatMap((service) => service.issueCarrier(identity)));
  const withActiveCarrier: AuldricConnectActorProvenance["Service"]["withActiveCarrier"] = (
    identity,
    use,
  ) => initialized.pipe(Effect.flatMap((service) => service.withActiveCarrier(identity, use)));
  const bindSession: AuldricConnectActorProvenance["Service"]["bindSession"] = (input) =>
    initialized.pipe(Effect.flatMap((service) => service.bindSession(input)));
  const resolve: AuldricConnectActorProvenance["Service"]["resolve"] = (sessionId) =>
    initialized.pipe(Effect.flatMap((service) => service.resolve(sessionId)));
  const deleteSessions: AuldricConnectActorProvenance["Service"]["deleteSessions"] = (sessionIds) =>
    hasAnySidecarFile(fallbackDatabasePath).pipe(
      Effect.flatMap((exists) =>
        exists
          ? initialized.pipe(Effect.flatMap((service) => service.deleteSessions(sessionIds)))
          : Effect.void,
      ),
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove stale Marketing actor provenance.", { cause }),
      ),
    );

  return AuldricConnectActorProvenance.of({
    stateRoot: fallbackStateRoot,
    databasePath: fallbackDatabasePath,
    establishLink,
    invalidateLink,
    hasHealthyActiveLink,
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
