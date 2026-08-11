// @effect-diagnostics nodeBuiltinImport:off - verifies the isolated native SQLite sidecar and filesystem modes.
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { AuthSessionId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import {
  AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET,
  CLOUD_LINKED_USER_ID,
  CLOUD_MINT_PUBLIC_KEY,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_ISSUER_SECRET,
  RELAY_URL_SECRET,
} from "../cloud/config.ts";
import * as AuthPairingLinks from "../persistence/AuthPairingLinks.ts";
import { PersistenceSqlError } from "../persistence/Errors.ts";
import { SqlitePersistenceMemory } from "../persistence/Layers/Sqlite.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as AuldricConnectActorProvenance from "./AuldricConnectActorProvenance.ts";
import {
  encodeAuldricConnectLinkEpoch,
  makeAuldricConnectLinkEpoch,
  normalizeAuldricConnectNativeLinkMaterial,
} from "./AuldricConnectLinkState.ts";
import * as AuldricMarketingStateRoot from "./AuldricMarketingStateRoot.ts";
import * as PairingGrantStore from "./PairingGrantStore.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as SessionStore from "./SessionStore.ts";
import {
  CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME,
  signConnectCloudUserSessionSubject,
  verifyConnectCloudUserSessionSubject,
} from "./utils.ts";

const ClientReadableSessionClaims = Schema.Struct({
  actor: Schema.optionalKey(Schema.Unknown),
  sub: Schema.optionalKey(Schema.String),
});
const decodeClientReadableSessionClaims = Schema.decodeUnknownSync(
  Schema.fromJsonString(ClientReadableSessionClaims),
);

const makeServerConfigLayer = () =>
  ServerConfig.layerTest(process.cwd(), { prefix: "auldric-verified-actor-test-" });

const makeEnvironmentAuthLayer = () =>
  EnvironmentAuth.layer.pipe(
    Layer.provide(SqlitePersistenceMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(makeServerConfigLayer()),
  );

const makePairingGrantStoreLayer = () =>
  PairingGrantStore.layer.pipe(
    Layer.provide(SqlitePersistenceMemory),
    Layer.provide(makeServerConfigLayer()),
  );

const makePairingGrantStoreTestLayer = (
  overrides: Partial<AuthPairingLinks.AuthPairingLinkRepository["Service"]>,
) =>
  Layer.effect(PairingGrantStore.PairingGrantStore, PairingGrantStore.make).pipe(
    Layer.provide(
      Layer.succeed(
        AuthPairingLinks.AuthPairingLinkRepository,
        AuthPairingLinks.AuthPairingLinkRepository.of({
          create: () => Effect.void,
          consumeAvailable: () => Effect.succeed(Option.none()),
          listActive: () => Effect.succeed([]),
          revoke: () => Effect.succeed(false),
          getByCredential: () => Effect.succeed(Option.none()),
          ...overrides,
        }),
      ),
    ),
    Layer.provide(makeServerConfigLayer()),
  );

const makeSessionStoreLayer = () =>
  SessionStore.layer.pipe(
    Layer.provideMerge(SqlitePersistenceMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(makeServerConfigLayer()),
  );

const makeSessionStoreWithSecretsLayer = () =>
  SessionStore.layer.pipe(
    Layer.provideMerge(SqlitePersistenceMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(makeServerConfigLayer()),
  );

const requestMetadata = {
  deviceType: "desktop" as const,
  os: "macOS",
  browser: "Chrome",
  ipAddress: "192.168.1.23",
};

const testCloudMintKeyPair = NodeCrypto.generateKeyPairSync("ed25519", {
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});

const persistNativeLink = Effect.fn("test.persistNativeLink")(function* (input: {
  readonly epoch: NonNullable<ReturnType<typeof makeAuldricConnectLinkEpoch>>;
  readonly material: NonNullable<ReturnType<typeof normalizeAuldricConnectNativeLinkMaterial>>;
}) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const encoder = new TextEncoder();
  yield* Effect.all(
    [
      secrets.set(RELAY_URL_SECRET, encoder.encode(input.material.relayUrl)),
      secrets.set(RELAY_ISSUER_SECRET, encoder.encode(input.material.relayIssuer)),
      secrets.set(CLOUD_LINKED_USER_ID, encoder.encode(input.material.cloudUserId)),
      secrets.set(
        RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
        encoder.encode(input.material.environmentCredential),
      ),
      secrets.set(CLOUD_MINT_PUBLIC_KEY, encoder.encode(input.material.cloudMintPublicKey)),
      secrets.set(
        AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET,
        encodeAuldricConnectLinkEpoch(input.epoch),
      ),
    ],
    { concurrency: 6 },
  );
});

const establishNativeLink = Effect.fn("test.establishNativeLink")(function* (
  provenance: AuldricConnectActorProvenance.AuldricConnectActorProvenance["Service"],
  identity: { readonly issuer: string; readonly subject: string },
  options?: {
    readonly generation?: string;
    readonly relayUrl?: string;
    readonly environmentCredential?: string;
  },
) {
  const material = normalizeAuldricConnectNativeLinkMaterial({
    relayUrl: options?.relayUrl ?? identity.issuer,
    relayIssuer: identity.issuer,
    cloudUserId: identity.subject,
    environmentCredential: options?.environmentCredential ?? "test-environment-credential",
    cloudMintPublicKey: testCloudMintKeyPair.publicKey,
  });
  if (material === null) return yield* Effect.die("invalid test native Connect link");
  const epoch = makeAuldricConnectLinkEpoch(
    options?.generation ?? NodeCrypto.randomUUID(),
    material,
  );
  if (epoch === null) return yield* Effect.die("invalid test native Connect epoch");
  yield* persistNativeLink({ epoch, material });
  yield* provenance.establishLink;
  return { epoch, material };
});

const readAuthSidecarSnapshot = (databasePath: string) => {
  const database = new NodeSqlite.DatabaseSync(databasePath);
  try {
    const objects = database
      .prepare(`
        SELECT type, name, tbl_name AS tableName, sql
        FROM sqlite_schema
        WHERE sql IS NOT NULL
          AND (
            name LIKE 'auldric_marketing_auth_%'
            OR tbl_name LIKE 'auldric_marketing_auth_%'
          )
        ORDER BY type, name
      `)
      .all();
    const tableRows = Object.fromEntries(
      [
        "auldric_marketing_auth_schema",
        "auldric_marketing_auth_cloud_link",
        "auldric_marketing_auth_session_actor",
      ].map((table) => {
        const exists = database
          .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get(table);
        return [
          table,
          exists === undefined
            ? null
            : database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
        ];
      }),
    );
    return {
      objects,
      tableRows,
      journalMode: database.prepare("PRAGMA journal_mode").get(),
      userVersion: database.prepare("PRAGMA user_version").get(),
    };
  } finally {
    database.close();
  }
};

const legacyActorSidecarDefinitions = {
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

function replaceWithExactLegacyActorSidecar(databasePath: string): void {
  const normalizeSql = (value: string) =>
    value
      .replace(/\s+/gu, " ")
      .replace(/\s*([(),=])\s*/gu, "$1")
      .trim()
      .toLowerCase();
  const tableNames = Object.keys(legacyActorSidecarDefinitions).toSorted() as ReadonlyArray<
    keyof typeof legacyActorSidecarDefinitions
  >;
  const fingerprint = `sha256:${NodeCrypto.createHash("sha256")
    .update(
      tableNames.map((table) => normalizeSql(legacyActorSidecarDefinitions[table])).join("\n"),
    )
    .digest("hex")}`;
  const database = new NodeSqlite.DatabaseSync(databasePath);
  try {
    database.exec("PRAGMA journal_mode = DELETE; BEGIN IMMEDIATE");
    for (const table of tableNames.toReversed()) database.exec(`DROP TABLE ${table}`);
    for (const table of tableNames) database.exec(legacyActorSidecarDefinitions[table]);
    database
      .prepare(`
        INSERT INTO auldric_marketing_auth_schema (
          namespace, version, schema_fingerprint
        ) VALUES (?, 1, ?)
      `)
      .run("auldric-marketing-connect-actor", fingerprint);
    database
      .prepare(`
        INSERT INTO auldric_marketing_auth_cloud_link (
          singleton, generation, issuer, subject, signed_carrier
        ) VALUES (1, ?, ?, ?, ?)
      `)
      .run(
        "legacy-generation",
        "https://relay.example.test",
        "legacy-user",
        "legacy-signed-carrier",
      );
    database
      .prepare(`
        INSERT INTO auldric_marketing_auth_session_actor (
          session_id, generation, signed_carrier
        ) VALUES (?, ?, ?)
      `)
      .run("legacy-session", "legacy-generation", "legacy-signed-carrier");
    database.exec("COMMIT");
  } catch (cause) {
    try {
      database.exec("ROLLBACK");
    } catch {
      // Preserve the original fixture construction failure.
    }
    throw cause;
  } finally {
    database.close();
  }
}

it.layer(NodeServices.layer)("Auldric verified T3 actor seam", (it) => {
  it.effect("keeps legacy Connect subjects actorless and rejects unsigned private carriers", () =>
    Effect.gen(function* () {
      const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
      const sessions = yield* SessionStore.SessionStore;
      const exchangeSubject = Effect.fn("test.exchangeSubject")(function* (subject: string) {
        const pairing = yield* serverAuth.createPairingLink({
          subject,
          proofKeyThumbprint: "proof-key-thumbprint",
        });
        const exchanged = yield* serverAuth.exchangeBootstrapCredentialForAccessToken(
          pairing.credential,
          undefined,
          requestMetadata,
          { proofKeyThumbprint: "proof-key-thumbprint" },
        );
        return {
          pairingSubject: pairing.subject,
          session: yield* sessions.verify(exchanged.access_token),
        };
      });

      const legacy = yield* exchangeSubject("cloud-connect");
      const unsignedError = yield* exchangeSubject(
        "t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest.user_123.generation-1",
      ).pipe(Effect.flip);

      expect(unsignedError._tag).toBe("ServerAuthAuthenticatedAccessTokenIssueError");
      expect(legacy.pairingSubject).toBe("cloud-connect");
      expect(legacy.session.subject).toBe("cloud-connect");
      expect(legacy.session.verifiedActor).toBeUndefined();
    }).pipe(Effect.provide(makeEnvironmentAuthLayer())),
  );

  it.effect("keeps signed Connect provenance out of client-visible pairing links", () =>
    Effect.gen(function* () {
      const bootstrapCredentials = yield* PairingGrantStore.PairingGrantStore;
      const privateSubject =
        "t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest.user_123.generation-1.server-signature";
      const issued = yield* bootstrapCredentials.issueOneTimeToken({
        subject: privateSubject,
        proofKeyThumbprint: "client-proof-key-thumbprint",
      });
      const active = yield* bootstrapCredentials.listActive();
      const consumed = yield* bootstrapCredentials.consume(issued.credential, {
        proofKeyThumbprint: "client-proof-key-thumbprint",
      });

      expect(active).toHaveLength(1);
      expect(active[0]?.subject).toBe("cloud-connect");
      expect(consumed.subject).toBe(privateSubject);
    }).pipe(Effect.provide(makePairingGrantStoreLayer())),
  );

  it.effect("sanitizes private Connect provenance in pairing persistence errors", () => {
    const repositoryFailure = new PersistenceSqlError({
      operation: "create-pairing-link",
      detail: "Database unavailable",
      cause: new Error("database unavailable"),
    });
    const privateSubject =
      "t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest.user_123.generation-1.server-signature";

    return Effect.gen(function* () {
      const pairingGrants = yield* PairingGrantStore.PairingGrantStore;
      const error = yield* Effect.flip(
        pairingGrants.issueOneTimeToken({ subject: privateSubject }),
      );

      if (error._tag !== "PairingCredentialIssueError") {
        return yield* Effect.die(error);
      }
      expect(error.subject).toBe("cloud-connect");
      expect(error.message).not.toContain("relay%2Eexample");
      expect(error.message).not.toContain("user_123");
    }).pipe(
      Effect.provide(
        makePairingGrantStoreTestLayer({
          create: () => Effect.fail(repositoryFailure),
        }),
      ),
    );
  });

  it.effect("carries a private verified actor through HTTP and WebSocket authentication", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const actor = {
        source: "t3-connect" as const,
        assurance: "relay-signed-dpop" as const,
        issuer: "https://relay.example.test",
        subject: "user_123",
      };
      yield* establishNativeLink(actorProvenance, actor);
      const signedCarrier = yield* actorProvenance.issueCarrier(actor);
      const issued = yield* sessions.issue({
        method: "dpop-access-token",
        subject: signedCarrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });
      const verified = yield* sessions.verify(issued.token);
      const websocket = yield* sessions.issueWebSocketToken(issued.sessionId);
      const verifiedWebSocket = yield* sessions.verifyWebSocketToken(websocket.token);
      const listed = yield* sessions.listActive();
      const sessionPayload = decodeClientReadableSessionClaims(
        Buffer.from(issued.token.split(".")[0] ?? "", "base64url").toString("utf8"),
      );
      const websocketPayload = decodeClientReadableSessionClaims(
        Buffer.from(websocket.token.split(".")[0] ?? "", "base64url").toString("utf8"),
      );

      expect(verified.verifiedActor).toEqual(actor);
      expect(verifiedWebSocket.verifiedActor).toEqual(actor);
      expect(verified.subject).toBe("cloud-connect");
      expect(verifiedWebSocket.subject).toBe("cloud-connect");
      expect(listed[0]?.subject).toBe("cloud-connect");
      expect(sessionPayload.actor).toBeUndefined();
      expect(websocketPayload.actor).toBeUndefined();
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("does not create a verified actor without a DPoP-bound session", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      yield* establishNativeLink(actorProvenance, identity);
      const signedCarrier = yield* actorProvenance.issueCarrier(identity);
      const issued = yield* sessions.issue({
        method: "bearer-access-token",
        subject: signedCarrier,
      });
      const verified = yield* sessions.verify(issued.token);

      expect(verified.verifiedActor).toBeUndefined();
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects copied namespaced provenance before returning a token", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const error = yield* sessions
        .issue({
          method: "dpop-access-token",
          subject:
            "t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest.user_123.generation-1.copied-signature",
          proofKeyThumbprint: "proof-key-thumbprint",
        })
        .pipe(Effect.flip);

      expect(error._tag).toBe("SessionCredentialIssueError");
    }).pipe(Effect.provide(makeSessionStoreLayer())),
  );

  it("signs and verifies the relay issuer and subject together", () => {
    const signingSecret = new TextEncoder().encode("test-connect-actor-signing-secret");
    const identity = {
      issuer: "https://relay.example.test",
      subject: "user:eu/123",
      linkGeneration: "generation-1",
    };
    const sessionSubject = signConnectCloudUserSessionSubject(identity, signingSecret);

    expect(CONNECT_ACTOR_SUBJECT_SIGNING_SECRET_NAME).toBe("connect-actor-subject-signing-key");
    expect(sessionSubject).toMatch(
      /^t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest\.user%3Aeu%2F123\.generation-1\.[A-Za-z0-9_-]+$/,
    );
    expect(verifyConnectCloudUserSessionSubject(sessionSubject, signingSecret)).toEqual(identity);
  });

  it("keeps identical subjects distinct across relay issuers", () => {
    const signingSecret = new TextEncoder().encode("test-connect-actor-signing-secret");
    const relayOne = signConnectCloudUserSessionSubject(
      { issuer: "https://one.relay.test", subject: "same-user", linkGeneration: "gen" },
      signingSecret,
    );
    const relayTwo = signConnectCloudUserSessionSubject(
      { issuer: "https://two.relay.test", subject: "same-user", linkGeneration: "gen" },
      signingSecret,
    );

    expect(relayOne).not.toBe(relayTwo);
    expect(verifyConnectCloudUserSessionSubject(relayOne, signingSecret)).toEqual({
      issuer: "https://one.relay.test",
      subject: "same-user",
      linkGeneration: "gen",
    });
    expect(verifyConnectCloudUserSessionSubject(relayTwo, signingSecret)).toEqual({
      issuer: "https://two.relay.test",
      subject: "same-user",
      linkGeneration: "gen",
    });
  });

  it("rejects issuer or subject tampering, unsigned subjects, and other signatures", () => {
    const signingSecret = new TextEncoder().encode("test-connect-actor-signing-secret");
    const sessionSubject = signConnectCloudUserSessionSubject(
      {
        issuer: "https://relay.example.test",
        subject: "user:eu/123",
        linkGeneration: "generation-1",
      },
      signingSecret,
    );
    const otherSecret = new TextEncoder().encode("different-signing-secret");

    expect(
      verifyConnectCloudUserSessionSubject(
        sessionSubject.replace("relay%2Eexample%2Etest", "other%2Eexample%2Etest"),
        signingSecret,
      ),
    ).toBeNull();
    expect(
      verifyConnectCloudUserSessionSubject(
        sessionSubject.replace("user%3Aeu%2F123", "user%3Aeu%2F456"),
        signingSecret,
      ),
    ).toBeNull();
    expect(verifyConnectCloudUserSessionSubject(sessionSubject, otherSecret)).toBeNull();
    expect(
      verifyConnectCloudUserSessionSubject(
        "t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest.user_123.generation-1",
        signingSecret,
      ),
    ).toBeNull();
    expect(verifyConnectCloudUserSessionSubject("cloud-connect", signingSecret)).toBeNull();
    expect(verifyConnectCloudUserSessionSubject("one-time-token", signingSecret)).toBeNull();
  });

  it.effect("keeps T3 state.sqlite schema invariant while using a restrictive sidecar", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      const schemaDigest = Effect.fn("test.schemaDigest")(function* () {
        const rows = yield* sql<{
          readonly type: string;
          readonly name: string;
          readonly tableName: string;
          readonly sql: string | null;
        }>`
          SELECT type, name, tbl_name AS "tableName", sql
          FROM sqlite_schema
          ORDER BY type, name
        `;
        const canonicalSchema = rows
          .flatMap((row) => [row.type, row.name, row.tableName, row.sql ?? ""])
          .map((value) => `${value.length}:${value}`)
          .join("");
        return NodeCrypto.createHash("sha256").update(canonicalSchema).digest("hex");
      });

      const before = yield* schemaDigest();
      yield* establishNativeLink(actorProvenance, identity);
      yield* actorProvenance.issueCarrier(identity);
      const after = yield* schemaDigest();
      const sidecarMode = NodeFS.statSync(actorProvenance.databasePath).mode & 0o777;
      const rootMode = NodeFS.statSync(actorProvenance.stateRoot).mode & 0o777;

      expect(after).toBe(before);
      expect(
        yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_schema WHERE name LIKE 'auldric_marketing_auth_%'
        `,
      ).toEqual([]);
      expect(sidecarMode).toBe(0o600);
      expect(rootMode).toBe(0o700);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("does not initialize the sidecar until native migrations are complete", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      for (const path of [
        actorProvenance.databasePath,
        `${actorProvenance.databasePath}-wal`,
        `${actorProvenance.databasePath}-shm`,
      ]) {
        if (NodeFS.existsSync(path)) NodeFS.unlinkSync(path);
      }
      yield* sql`DROP TABLE effect_sql_migrations`;

      const reopened = yield* AuldricConnectActorProvenance.make;
      const result = yield* establishNativeLink(reopened, {
        issuer: "https://relay.example.test",
        subject: "user_123",
      }).pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(NodeFS.existsSync(reopened.databasePath)).toBe(false);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("migrates exact v1 actor state to actorless v2 without preserving old authority", () =>
    Effect.gen(function* () {
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      replaceWithExactLegacyActorSidecar(actorProvenance.databasePath);

      const reopened = yield* AuldricConnectActorProvenance.make;
      const snapshot = readAuthSidecarSnapshot(reopened.databasePath);
      const ledgerRows = snapshot.tableRows.auldric_marketing_auth_schema as ReadonlyArray<{
        readonly version?: number;
      }>;

      expect(ledgerRows).toHaveLength(1);
      expect(ledgerRows[0]?.version).toBe(2);
      expect(snapshot.tableRows.auldric_marketing_auth_cloud_link).toEqual([]);
      expect(snapshot.tableRows.auldric_marketing_auth_session_actor).toEqual([]);
      const database = new NodeSqlite.DatabaseSync(reopened.databasePath);
      const linkColumns = database
        .prepare("PRAGMA table_info(auldric_marketing_auth_cloud_link)")
        .all()
        .map((row) => (row as { readonly name: string }).name);
      database.close();
      expect(linkColumns).toEqual([
        "singleton",
        "generation",
        "relay_url",
        "issuer",
        "native_fingerprint",
      ]);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("invalidates established HTTP and WebSocket actors across unlink and relink", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      yield* establishNativeLink(actorProvenance, identity);
      const firstCarrier = yield* actorProvenance.issueCarrier(identity);
      const first = yield* sessions.issue({
        method: "dpop-access-token",
        subject: firstCarrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });
      const ticket = yield* sessions.issueWebSocketToken(first.sessionId);
      expect((yield* sessions.verify(first.token)).verifiedActor?.subject).toBe("user_123");
      expect((yield* sessions.verifyWebSocketToken(ticket.token)).verifiedActor?.subject).toBe(
        "user_123",
      );

      yield* establishNativeLink(actorProvenance, identity);
      const relinkedCarrier = yield* actorProvenance.issueCarrier(identity);
      expect(relinkedCarrier).not.toBe(firstCarrier);
      expect((yield* sessions.verify(first.token)).verifiedActor).toBeUndefined();
      expect((yield* sessions.verifyWebSocketToken(ticket.token)).verifiedActor).toBeUndefined();
      const relinked = yield* sessions.issue({
        method: "dpop-access-token",
        subject: relinkedCarrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });
      expect(Option.isSome(yield* sessions.resolveVerifiedActor(relinked.sessionId))).toBe(true);

      yield* actorProvenance.invalidateLink;
      expect((yield* sessions.verify(first.token)).verifiedActor).toBeUndefined();
      expect((yield* sessions.verifyWebSocketToken(ticket.token)).verifiedActor).toBeUndefined();
      expect(Option.isNone(yield* sessions.resolveVerifiedActor(first.sessionId))).toBe(true);
      expect(Option.isNone(yield* sessions.resolveVerifiedActor(relinked.sessionId))).toBe(true);

      yield* establishNativeLink(actorProvenance, identity);
      const secondCarrier = yield* actorProvenance.issueCarrier(identity);
      expect(secondCarrier).not.toBe(relinkedCarrier);
      const staleError = yield* sessions
        .issue({
          method: "dpop-access-token",
          subject: relinkedCarrier,
          proofKeyThumbprint: "proof-key-thumbprint",
        })
        .pipe(Effect.flip);
      expect(staleError._tag).toBe("SessionCredentialIssueError");

      const second = yield* sessions.issue({
        method: "dpop-access-token",
        subject: secondCarrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });
      expect(Option.isSome(yield* sessions.resolveVerifiedActor(second.sessionId))).toBe(true);
      yield* sessions.revoke(second.sessionId);
      expect(Option.isNone(yield* sessions.resolveVerifiedActor(second.sessionId))).toBe(true);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("fails closed when native Connect state rolls back across a same-user relink", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "same-user" };
      const firstLink = yield* establishNativeLink(actorProvenance, identity, {
        generation: "64cfc8c4-b2c6-4e89-a457-a23ce9f0c1b8",
        environmentCredential: "first-link-credential",
      });
      const firstCarrier = yield* actorProvenance.issueCarrier(identity);
      const firstSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: firstCarrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });

      const secondLink = yield* establishNativeLink(actorProvenance, identity, {
        generation: "530c39b7-50b9-4656-8ed4-8f5ad16ad377",
        environmentCredential: "second-link-credential",
      });
      const secondCarrier = yield* actorProvenance.issueCarrier(identity);
      const secondSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: secondCarrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });
      expect((yield* sessions.verify(secondSession.token)).verifiedActor?.subject).toBe(
        "same-user",
      );

      yield* persistNativeLink(firstLink);
      expect(
        Result.isFailure(
          yield* actorProvenance.resolve(secondSession.sessionId).pipe(Effect.result),
        ),
      ).toBe(true);
      expect((yield* sessions.verify(secondSession.token)).verifiedActor).toBeUndefined();
      expect(
        Result.isFailure(yield* actorProvenance.issueCarrier(identity).pipe(Effect.result)),
      ).toBe(true);
      expect(Option.isNone(yield* sessions.resolveVerifiedActor(firstSession.sessionId))).toBe(
        true,
      );

      yield* persistNativeLink(secondLink);
      expect((yield* sessions.verify(secondSession.token)).verifiedActor?.subject).toBe(
        "same-user",
      );

      yield* secrets.remove(CLOUD_LINKED_USER_ID);
      expect((yield* sessions.verify(secondSession.token)).verifiedActor).toBeUndefined();
      yield* persistNativeLink(secondLink);
      yield* secrets.set(
        AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET,
        new TextEncoder().encode('{"schemaVersion":1,"generation":"corrupt"}'),
      );
      expect((yield* sessions.verify(secondSession.token)).verifiedActor).toBeUndefined();
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("projects tampered or forward sidecar state as actorless without breaking Dev", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      yield* establishNativeLink(actorProvenance, identity);
      const carrier = yield* actorProvenance.issueCarrier(identity);
      const issued = yield* sessions.issue({
        method: "dpop-access-token",
        subject: carrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });

      const database = new NodeSqlite.DatabaseSync(actorProvenance.databasePath);
      database
        .prepare(`
          UPDATE auldric_marketing_auth_session_actor
          SET signed_carrier = signed_carrier || 'tampered'
          WHERE session_id = ?
        `)
        .run(issued.sessionId);
      database.close();

      const strictResult = yield* actorProvenance.resolve(issued.sessionId).pipe(Effect.result);
      expect(Result.isFailure(strictResult)).toBe(true);
      expect(Option.isNone(yield* sessions.resolveVerifiedActor(issued.sessionId))).toBe(true);
      expect((yield* sessions.verify(issued.token)).verifiedActor).toBeUndefined();

      const devSession = yield* sessions.issue({ subject: "native-dev" });
      expect((yield* sessions.verify(devSession.token)).subject).toBe("native-dev");
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("expires Marketing authority for an already-issued WebSocket ticket", () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      yield* establishNativeLink(actorProvenance, identity);
      const carrier = yield* actorProvenance.issueCarrier(identity);
      const issued = yield* sessions.issue({
        method: "dpop-access-token",
        subject: carrier,
        proofKeyThumbprint: "proof-key-thumbprint",
        ttl: Duration.seconds(1),
      });
      const ticket = yield* sessions.issueWebSocketToken(issued.sessionId, {
        ttl: Duration.minutes(5),
      });
      expect((yield* sessions.verifyWebSocketToken(ticket.token)).verifiedActor?.subject).toBe(
        "user_123",
      );

      yield* TestClock.adjust(Duration.seconds(2));

      expect(Option.isNone(yield* sessions.resolveVerifiedActor(issued.sessionId))).toBe(true);
      expect(Result.isFailure(yield* sessions.verify(issued.token).pipe(Effect.result))).toBe(true);
      expect(
        Result.isFailure(yield* sessions.verifyWebSocketToken(ticket.token).pipe(Effect.result)),
      ).toBe(true);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("serializes mint and unlink across store factories sharing one state root", () =>
    Effect.gen(function* () {
      const firstStore = yield* AuldricConnectActorProvenance.make;
      const secondStore = yield* AuldricConnectActorProvenance.make;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      yield* establishNativeLink(firstStore, identity);
      const mintEntered = yield* Deferred.make<void>();
      const releaseMint = yield* Deferred.make<void>();
      const unlinkFinished = yield* Deferred.make<void>();
      const mintFiber = yield* firstStore
        .withActiveCarrier(identity, (carrier) =>
          Deferred.succeed(mintEntered, undefined).pipe(
            Effect.andThen(Deferred.await(releaseMint)),
            Effect.as(carrier),
          ),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(mintEntered);
      const unlinkFiber = yield* secondStore.invalidateLink.pipe(
        Effect.tap(() => Deferred.succeed(unlinkFinished, undefined)),
        Effect.forkChild,
      );

      yield* Effect.yieldNow;
      expect(Option.isNone(yield* Deferred.poll(unlinkFinished))).toBe(true);
      yield* Deferred.succeed(releaseMint, undefined);
      const mintedCarrier = yield* Fiber.join(mintFiber);
      yield* Fiber.join(unlinkFiber);
      expect(mintedCarrier).toContain("t3-connect:cloud-user:v2:");
      expect(Result.isFailure(yield* firstStore.issueCarrier(identity).pipe(Effect.result))).toBe(
        true,
      );
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("revokes an orphaned native session when sidecar binding fails", () =>
    Effect.gen(function* () {
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const identity = { issuer: "https://relay.example.test", subject: "user_123" };
      yield* establishNativeLink(actorProvenance, identity);
      const carrier = yield* actorProvenance.issueCarrier(identity);
      const nativeCreated = yield* Ref.make(false);
      const nativeRevoked = yield* Ref.make(false);
      const sessionId = AuthSessionId.make("orphan-session");
      const result = yield* actorProvenance
        .bindSession({
          sessionId,
          signedCarrier: carrier,
          createNativeSession: Ref.set(nativeCreated, true).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                const database = new NodeSqlite.DatabaseSync(actorProvenance.databasePath);
                database.exec(`
                  CREATE TRIGGER test_reject_actor_bind
                  BEFORE INSERT ON auldric_marketing_auth_session_actor
                  BEGIN
                    SELECT RAISE(FAIL, 'injected sidecar failure');
                  END
                `);
                database.close();
              }),
            ),
          ),
          rollbackNativeSession: Ref.set(nativeRevoked, true),
        })
        .pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(yield* Ref.get(nativeCreated)).toBe(true);
      expect(yield* Ref.get(nativeRevoked)).toBe(true);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects a partial sidecar without creating its missing table", () =>
    Effect.gen(function* () {
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const database = new NodeSqlite.DatabaseSync(actorProvenance.databasePath);
      database.exec(
        "PRAGMA journal_mode = DELETE; DROP TABLE auldric_marketing_auth_session_actor",
      );
      database.close();
      const before = readAuthSidecarSnapshot(actorProvenance.databasePath);

      const reopened = yield* AuldricConnectActorProvenance.make;
      const result = yield* establishNativeLink(reopened, {
        issuer: "https://relay.example.test",
        subject: "user_123",
      }).pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(readAuthSidecarSnapshot(actorProvenance.databasePath)).toEqual(before);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects a forward sidecar ledger without rewriting its version", () =>
    Effect.gen(function* () {
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const database = new NodeSqlite.DatabaseSync(actorProvenance.databasePath);
      database.exec("PRAGMA ignore_check_constraints = ON");
      database.prepare("UPDATE auldric_marketing_auth_schema SET version = 3").run();
      database.close();
      const before = readAuthSidecarSnapshot(actorProvenance.databasePath);

      const reopened = yield* AuldricConnectActorProvenance.make;
      const result = yield* establishNativeLink(reopened, {
        issuer: "https://relay.example.test",
        subject: "user_123",
      }).pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(readAuthSidecarSnapshot(actorProvenance.databasePath)).toEqual(before);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects corrupt auth-prefixed schema without dropping the unknown object", () =>
    Effect.gen(function* () {
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const database = new NodeSqlite.DatabaseSync(actorProvenance.databasePath);
      database.exec(`
        CREATE TABLE auldric_marketing_auth_unexpected (
          value TEXT NOT NULL
        ) STRICT
      `);
      database.close();
      const before = readAuthSidecarSnapshot(actorProvenance.databasePath);

      const reopened = yield* AuldricConnectActorProvenance.make;
      const result = yield* establishNativeLink(reopened, {
        issuer: "https://relay.example.test",
        subject: "user_123",
      }).pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(readAuthSidecarSnapshot(actorProvenance.databasePath)).toEqual(before);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects a hard-link alias to T3 state without opening or changing it", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      for (const path of [
        actorProvenance.databasePath,
        `${actorProvenance.databasePath}-wal`,
        `${actorProvenance.databasePath}-shm`,
      ]) {
        if (NodeFS.existsSync(path)) NodeFS.unlinkSync(path);
      }
      NodeFS.mkdirSync(NodePath.dirname(config.dbPath), { recursive: true });
      const nativeDatabase = new NodeSqlite.DatabaseSync(config.dbPath);
      nativeDatabase.exec("CREATE TABLE native_t3_state (value TEXT NOT NULL) STRICT");
      nativeDatabase.close();
      const nativeDigest = NodeCrypto.createHash("sha256")
        .update(NodeFS.readFileSync(config.dbPath))
        .digest("hex");
      NodeFS.linkSync(config.dbPath, actorProvenance.databasePath);

      const reopened = yield* AuldricConnectActorProvenance.make;
      const result = yield* establishNativeLink(reopened, {
        issuer: "https://relay.example.test",
        subject: "user_123",
      }).pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(
        NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(config.dbPath)).digest("hex"),
      ).toBe(nativeDigest);
      const verifiedNativeDatabase = new NodeSqlite.DatabaseSync(config.dbPath);
      expect(
        verifiedNativeDatabase
          .prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'auldric_marketing_auth_%'")
          .all(),
      ).toEqual([]);
      verifiedNativeDatabase.close();
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects a configured root alias to the native T3 state directory", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const aliasPath = NodePath.join(config.baseDir, "native-state-alias");
      NodeFS.symlinkSync(config.stateDir, aliasPath, "dir");
      const previous = process.env.AULDRIC_MARKETING_STATE_ROOT;
      process.env.AULDRIC_MARKETING_STATE_ROOT = aliasPath;

      const result = yield* Effect.gen(function* () {
        const root = yield* AuldricMarketingStateRoot.make;
        return yield* root.resolve.pipe(Effect.result);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (previous === undefined) delete process.env.AULDRIC_MARKETING_STATE_ROOT;
            else process.env.AULDRIC_MARKETING_STATE_ROOT = previous;
          }),
        ),
      );

      expect(Result.isFailure(result)).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(config.stateDir, "auth-provenance.sqlite"))).toBe(
        false,
      );
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("preserves the mode of an existing operator-selected root without a marker", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const operatorRoot = NodePath.join(config.baseDir, "operator-selected-marketing-state");
      NodeFS.mkdirSync(operatorRoot, { mode: 0o755 });
      NodeFS.chmodSync(operatorRoot, 0o755);
      const previous = process.env.AULDRIC_MARKETING_STATE_ROOT;
      process.env.AULDRIC_MARKETING_STATE_ROOT = operatorRoot;

      const reopened = yield* Effect.gen(function* () {
        const root = yield* AuldricMarketingStateRoot.make;
        return yield* AuldricConnectActorProvenance.make.pipe(
          Effect.provideService(AuldricMarketingStateRoot.AuldricMarketingStateRoot, root),
        );
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (previous === undefined) delete process.env.AULDRIC_MARKETING_STATE_ROOT;
            else process.env.AULDRIC_MARKETING_STATE_ROOT = previous;
          }),
        ),
      );

      expect(NodeFS.statSync(operatorRoot).mode & 0o777).toBe(0o755);
      expect(NodeFS.statSync(reopened.databasePath).mode & 0o777).toBe(0o600);
      expect(NodeFS.existsSync(NodePath.join(operatorRoot, ".auldric-marketing-state-root"))).toBe(
        false,
      );
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );

  it.effect("rejects a corrupt dedicated-root marker without chmod or sidecar repair", () =>
    Effect.gen(function* () {
      const actorProvenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const markerPath = NodePath.join(actorProvenance.stateRoot, ".auldric-marketing-state-root");
      NodeFS.writeFileSync(markerPath, "corrupt-marker\n");
      NodeFS.chmodSync(actorProvenance.stateRoot, 0o755);
      const before = readAuthSidecarSnapshot(actorProvenance.databasePath);

      const root = yield* AuldricMarketingStateRoot.make;
      const reopened = yield* AuldricConnectActorProvenance.make.pipe(
        Effect.provideService(AuldricMarketingStateRoot.AuldricMarketingStateRoot, root),
      );
      const result = yield* establishNativeLink(reopened, {
        issuer: "https://relay.example.test",
        subject: "user_123",
      }).pipe(Effect.result);

      expect(Result.isFailure(result)).toBe(true);
      expect(NodeFS.statSync(actorProvenance.stateRoot).mode & 0o777).toBe(0o755);
      expect(readAuthSidecarSnapshot(actorProvenance.databasePath)).toEqual(before);
    }).pipe(Effect.provide(makeSessionStoreWithSecretsLayer())),
  );
});
