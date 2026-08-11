import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "node:crypto";
import type { MarketingCanonicalRegistry } from "@auldric/marketing-domain/canonical-store";
import {
  MarketingIdempotencyKey,
  MarketingOrganizationId,
  MarketingProjectId,
  MarketingWorkspaceId,
  type MarketingWorkspaceSelection,
} from "@auldric/marketing-domain/identity";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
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
import { SqlitePersistenceMemory } from "../persistence/Layers/Sqlite.ts";
import * as AuldricConnectActorProvenance from "./AuldricConnectActorProvenance.ts";
import {
  encodeAuldricConnectLinkEpoch,
  makeAuldricConnectLinkEpoch,
  normalizeAuldricConnectNativeLinkMaterial,
} from "./AuldricConnectLinkState.ts";
import {
  AuldricMarketingAuthorization,
  layer as AuldricMarketingAuthorizationLayer,
  make as makeAuldricMarketingAuthorization,
  type AuldricMarketingRequestAuthority,
} from "./AuldricMarketingAuthorization.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as SessionStore from "./SessionStore.ts";

const makeServerConfigLayer = () =>
  ServerConfig.layerTest(process.cwd(), { prefix: "auldric-marketing-authorization-test-" });

const makeEnvironmentAuthLayer = () =>
  EnvironmentAuth.layer.pipe(
    Layer.provideMerge(SqlitePersistenceMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provide(makeServerConfigLayer()),
  );

const makeMarketingAuthorizationLayer = () =>
  AuldricMarketingAuthorizationLayer.pipe(Layer.provideMerge(makeEnvironmentAuthLayer()));

function uuid(suffix: number): string {
  return `123e4567-e89b-42d3-a456-${String(suffix).padStart(12, "0")}`;
}

function selection(seed: number): MarketingWorkspaceSelection {
  return {
    organizationId: MarketingOrganizationId.make(`morg_${uuid(seed)}`),
    projectId: MarketingProjectId.make(`mprj_${uuid(seed)}`),
    workspaceId: MarketingWorkspaceId.make(`mwsp_${uuid(seed)}`),
  };
}

const identity = {
  source: "t3-connect" as const,
  assurance: "relay-signed-dpop" as const,
  issuer: "https://relay.example.test",
  subject: "user_123",
};

const testCloudMintKeyPair = NodeCrypto.generateKeyPairSync("ed25519", {
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});

const establishNativeLink = Effect.fn("test.establishNativeLink")(function* (
  provenance: AuldricConnectActorProvenance.AuldricConnectActorProvenance["Service"],
  actor: { readonly issuer: string; readonly subject: string },
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const material = normalizeAuldricConnectNativeLinkMaterial({
    relayUrl: actor.issuer,
    relayIssuer: actor.issuer,
    cloudUserId: actor.subject,
    environmentCredential: `credential-${actor.subject}`,
    cloudMintPublicKey: testCloudMintKeyPair.publicKey,
  });
  if (material === null) return yield* Effect.die("invalid test native Connect link");
  const epoch = makeAuldricConnectLinkEpoch(NodeCrypto.randomUUID(), material);
  if (epoch === null) return yield* Effect.die("invalid test native Connect epoch");
  const encoder = new TextEncoder();
  yield* Effect.all(
    [
      secrets.set(RELAY_URL_SECRET, encoder.encode(material.relayUrl)),
      secrets.set(RELAY_ISSUER_SECRET, encoder.encode(material.relayIssuer)),
      secrets.set(CLOUD_LINKED_USER_ID, encoder.encode(material.cloudUserId)),
      secrets.set(
        RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
        encoder.encode(material.environmentCredential),
      ),
      secrets.set(CLOUD_MINT_PUBLIC_KEY, encoder.encode(material.cloudMintPublicKey)),
      secrets.set(
        AULDRIC_MARKETING_CONNECT_LINK_EPOCH_SECRET,
        encodeAuldricConnectLinkEpoch(epoch),
      ),
    ],
    { concurrency: 6 },
  );
  yield* provenance.establishLink;
});

const permissiveRegistry: MarketingCanonicalRegistry = {
  validatePayload: (_context, payload) => Effect.succeed(payload as Schema.Json),
  projectFacts: () => Effect.succeed([]),
  validateDefinition: () => Effect.void,
  validateRenderer: () => Effect.void,
};

it.layer(NodeServices.layer)("AuldricMarketingAuthorization", (it) => {
  it.effect("revalidates an established HTTP and WebSocket principal for every operation", () =>
    Effect.gen(function* () {
      const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
      let marketingActorRevalidations = 0;
      const marketing = yield* makeAuldricMarketingAuthorization.pipe(
        Effect.provideService(
          EnvironmentAuth.EnvironmentAuth,
          EnvironmentAuth.EnvironmentAuth.of({
            ...environmentAuth,
            resolveVerifiedActor: (sessionId) =>
              Effect.sync(() => {
                marketingActorRevalidations += 1;
              }).pipe(Effect.andThen(environmentAuth.resolveVerifiedActor(sessionId))),
          }),
        ),
      );
      const sessions = yield* SessionStore.SessionStore;
      const provenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const workspaceSelection = selection(1);

      yield* establishNativeLink(provenance, identity);
      const carrier = yield* provenance.issueCarrier(identity);
      const issued = yield* sessions.issue({
        method: "dpop-access-token",
        subject: carrier,
        proofKeyThumbprint: "proof-key-thumbprint",
      });
      const httpPrincipal = yield* sessions.verify(issued.token);
      const socketTicket = yield* sessions.issueWebSocketToken(issued.sessionId);
      const socketPrincipal = yield* sessions.verifyWebSocketToken(socketTicket.token);
      expect(marketingActorRevalidations).toBe(0);
      const httpAuthority = marketing.bindPrincipal(httpPrincipal);
      const socketAuthority = marketing.bindPrincipal(socketPrincipal);
      const store = yield* marketing.workspaceStore;
      const canonicalStore = yield* marketing.makeCanonicalStore(permissiveRegistry);
      expect(marketingActorRevalidations).toBe(0);

      const owner = yield* store.bootstrap({
        requestAuthority: httpAuthority,
        selection: workspaceSelection,
        idempotencyKey: MarketingIdempotencyKey.make("live-session-owner"),
      });
      expect(marketingActorRevalidations).toBe(1);
      expect(owner.marketingRole).toBe("approver");
      const ordinaryRecovery = yield* store
        .recoverLegacyApprover({
          requestAuthority: httpAuthority,
          selection: workspaceSelection,
          targetMarketingActorId: owner.marketingActorId,
        })
        .pipe(Effect.flip);
      expect(ordinaryRecovery._tag).toBe("MarketingActorResolutionError");
      const trustedRecovery = marketing.bindTrustedRoleRecovery({
        principal: httpPrincipal,
        selection: workspaceSelection,
        targetMarketingActorId: owner.marketingActorId,
      });
      const unnecessaryRecovery = yield* store
        .recoverLegacyApprover({
          requestAuthority: trustedRecovery,
          selection: workspaceSelection,
          targetMarketingActorId: owner.marketingActorId,
        })
        .pipe(Effect.flip);
      expect(unnecessaryRecovery._tag).toBe("MarketingWorkspaceConflictError");
      expect(
        yield* canonicalStore.exportSnapshot({
          requestAuthority: socketAuthority,
          selection: workspaceSelection,
        }),
      ).toMatchObject({
        format: "auldric-marketing-canonical-v1",
        exportedByActorId: owner.marketingActorId,
        exportedByRole: "approver",
        records: [],
      });

      const copiedAuthority = {
        ...socketAuthority,
      } as AuldricMarketingRequestAuthority;
      const copiedFailure = yield* canonicalStore
        .exportSnapshot({
          requestAuthority: copiedAuthority,
          selection: workspaceSelection,
        })
        .pipe(Effect.flip);
      expect(copiedFailure._tag).toBe("MarketingActorResolutionError");

      yield* sessions.revoke(issued.sessionId);
      const revokedFailure = yield* canonicalStore
        .exportSnapshot({
          requestAuthority: socketAuthority,
          selection: workspaceSelection,
        })
        .pipe(Effect.flip);
      expect(revokedFailure._tag).toBe("MarketingActorResolutionError");
    }).pipe(Effect.provide(makeMarketingAuthorizationLayer())),
  );

  it.effect("fails a cached socket authority closed after expiry, unlink, or relink", () =>
    Effect.gen(function* () {
      const marketing = yield* AuldricMarketingAuthorization;
      const sessions = yield* SessionStore.SessionStore;
      const provenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const workspaceSelection = selection(2);

      yield* establishNativeLink(provenance, identity);
      const expiringCarrier = yield* provenance.issueCarrier(identity);
      const expiringSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: expiringCarrier,
        proofKeyThumbprint: "expiry-proof-key",
        ttl: Duration.seconds(1),
      });
      const expiringTicket = yield* sessions.issueWebSocketToken(expiringSession.sessionId, {
        ttl: Duration.minutes(5),
      });
      const expiringAuthority = marketing.bindPrincipal(
        yield* sessions.verifyWebSocketToken(expiringTicket.token),
      );
      const store = yield* marketing.workspaceStore;
      const canonicalStore = yield* marketing.makeCanonicalStore(permissiveRegistry);
      yield* store.bootstrap({
        requestAuthority: expiringAuthority,
        selection: workspaceSelection,
        idempotencyKey: MarketingIdempotencyKey.make("expiring-session-owner"),
      });

      yield* TestClock.adjust(Duration.seconds(2));
      expect(
        (yield* canonicalStore
          .exportSnapshot({
            requestAuthority: expiringAuthority,
            selection: workspaceSelection,
          })
          .pipe(Effect.flip))._tag,
      ).toBe("MarketingActorResolutionError");

      yield* establishNativeLink(provenance, identity);
      const activeCarrier = yield* provenance.issueCarrier(identity);
      const activeSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: activeCarrier,
        proofKeyThumbprint: "active-proof-key",
      });
      const activeAuthority = marketing.bindPrincipal(yield* sessions.verify(activeSession.token));
      yield* canonicalStore.exportSnapshot({
        requestAuthority: activeAuthority,
        selection: workspaceSelection,
      });

      yield* establishNativeLink(provenance, identity);
      expect(
        (yield* canonicalStore
          .exportSnapshot({
            requestAuthority: activeAuthority,
            selection: workspaceSelection,
          })
          .pipe(Effect.flip))._tag,
      ).toBe("MarketingActorResolutionError");

      const relinkedCarrier = yield* provenance.issueCarrier(identity);
      const relinkedSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: relinkedCarrier,
        proofKeyThumbprint: "relinked-proof-key",
      });
      const relinkedAuthority = marketing.bindPrincipal(
        yield* sessions.verify(relinkedSession.token),
      );
      yield* canonicalStore.exportSnapshot({
        requestAuthority: relinkedAuthority,
        selection: workspaceSelection,
      });

      yield* provenance.invalidateLink;
      expect(
        (yield* canonicalStore
          .exportSnapshot({
            requestAuthority: relinkedAuthority,
            selection: workspaceSelection,
          })
          .pipe(Effect.flip))._tag,
      ).toBe("MarketingActorResolutionError");
    }).pipe(Effect.provide(makeMarketingAuthorizationLayer())),
  );

  it.effect("revalidates an invitation after it waits for the membership lock", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const marketing = yield* AuldricMarketingAuthorization;
        const sessions = yield* SessionStore.SessionStore;
        const provenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
        const workspaceSelection = selection(4);

        yield* establishNativeLink(provenance, identity);
        const ownerSession = yield* sessions.issue({
          method: "dpop-access-token",
          subject: yield* provenance.issueCarrier(identity),
          proofKeyThumbprint: "lock-holder-proof",
        });
        const ownerAuthority = marketing.bindPrincipal(yield* sessions.verify(ownerSession.token));
        const store = yield* marketing.workspaceStore;
        yield* store.bootstrap({
          requestAuthority: ownerAuthority,
          selection: workspaceSelection,
          idempotencyKey: MarketingIdempotencyKey.make("lock-holder-owner"),
        });

        const expiringSession = yield* sessions.issue({
          method: "dpop-access-token",
          subject: yield* provenance.issueCarrier(identity),
          proofKeyThumbprint: "queued-invitation-proof",
          ttl: Duration.seconds(1),
        });
        const invitationAuthority = marketing.bindTrustedInvitation({
          principal: yield* sessions.verify(expiringSession.token),
          selection: workspaceSelection,
          role: "approver",
        });
        const lockHeld = yield* Deferred.make<void>();
        const releaseLock = yield* Deferred.make<void>();
        const holder = yield* Effect.forkChild(
          store.resolve({ requestAuthority: ownerAuthority, selection: workspaceSelection }, () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(lockHeld, undefined);
              yield* Deferred.await(releaseLock);
            }),
          ),
        );
        yield* Deferred.await(lockHeld);

        const queuedJoin = yield* Effect.forkChild(
          Effect.result(
            store.join({
              requestAuthority: invitationAuthority,
              selection: workspaceSelection,
              role: "approver",
            }),
          ),
        );
        yield* Effect.yieldNow;
        yield* TestClock.adjust(Duration.seconds(2));
        yield* Deferred.succeed(releaseLock, undefined);
        yield* Fiber.join(holder);

        const result = yield* Fiber.join(queuedJoin);
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") {
          expect(result.failure._tag).toBe("MarketingActorResolutionError");
        }
      }).pipe(Effect.provide(makeMarketingAuthorizationLayer())),
    ),
  );

  it.effect("allows only an active approver to remove a production membership", () =>
    Effect.gen(function* () {
      const marketing = yield* AuldricMarketingAuthorization;
      const sessions = yield* SessionStore.SessionStore;
      const provenance = yield* AuldricConnectActorProvenance.AuldricConnectActorProvenance;
      const workspaceSelection = selection(3);

      yield* establishNativeLink(provenance, identity);
      const ownerSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: yield* provenance.issueCarrier(identity),
        proofKeyThumbprint: "owner-removal-proof",
      });
      const ownerAuthority = marketing.bindPrincipal(yield* sessions.verify(ownerSession.token));
      const store = yield* marketing.workspaceStore;
      const owner = yield* store.bootstrap({
        requestAuthority: ownerAuthority,
        selection: workspaceSelection,
        idempotencyKey: MarketingIdempotencyKey.make("membership-removal-owner"),
      });

      const replacementIdentity = { ...identity, subject: "user_456" };
      yield* establishNativeLink(provenance, replacementIdentity);
      const replacementSession = yield* sessions.issue({
        method: "dpop-access-token",
        subject: yield* provenance.issueCarrier(replacementIdentity),
        proofKeyThumbprint: "replacement-removal-proof",
      });
      const replacementPrincipal = yield* sessions.verify(replacementSession.token);
      const replacementAuthority = marketing.bindTrustedInvitation({
        principal: replacementPrincipal,
        selection: workspaceSelection,
        role: "approver",
      });
      const replacement = yield* store.join({
        requestAuthority: replacementAuthority,
        selection: workspaceSelection,
        role: "approver",
      });

      expect(
        yield* store.revokeMembership({
          requestAuthority: replacementAuthority,
          selection: workspaceSelection,
          targetMarketingActorId: owner.marketingActorId,
        }),
      ).toBe(true);
      const finalApprover = yield* store
        .revokeMembership({
          requestAuthority: replacementAuthority,
          selection: workspaceSelection,
          targetMarketingActorId: replacement.marketingActorId,
        })
        .pipe(Effect.flip);
      expect(finalApprover._tag).toBe("MarketingWorkspaceConflictError");
    }).pipe(Effect.provide(makeMarketingAuthorizationLayer())),
  );
});
