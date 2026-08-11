// @effect-diagnostics nodeBuiltinImport:off - exercises canonical Ed25519 keys at the outbound TLS trust boundary.
import * as NodeCrypto from "node:crypto";

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { HttpClient, HttpClientResponse } from "effect/unstable/http";

import {
  RELAY_TRUST_METADATA_PATH,
  resolveAuldricRelayTrustAnchorWith,
} from "./AuldricRelayTrustAnchor.ts";

const relayKeyPair = NodeCrypto.generateKeyPairSync("ed25519", {
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});

const payload = {
  relayUrl: "https://relay.example.test",
  relayIssuer: "https://issuer.example.test",
  cloudUserId: "user_123",
  environmentCredential: "environment-credential",
  cloudMintPublicKey: relayKeyPair.publicKey,
  endpointRuntime: null,
} as const;

function metadataClient(input?: {
  readonly status?: number;
  readonly relayIssuer?: string;
  readonly cloudMintPublicKey?: string;
  readonly requests?: Array<{
    readonly method: string;
    readonly url: string;
    readonly body: string;
  }>;
}) {
  return HttpClient.make((request) => {
    input?.requests?.push({
      method: request.method,
      url: request.url,
      body: request.body._tag,
    });
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json(
          {
            schemaVersion: 1,
            relayIssuer: input?.relayIssuer ?? payload.relayIssuer,
            cloudMintPublicKey: input?.cloudMintPublicKey ?? relayKeyPair.publicKey,
          },
          { status: input?.status ?? 200 },
        ),
      ),
    );
  });
}

it("uses the fixed well-known trust metadata path", () => {
  expect(RELAY_TRUST_METADATA_PATH).toBe("/.well-known/t3-connect-relay");
});

it.effect("accepts only metadata fetched directly from the exact configured relay origin", () =>
  Effect.gen(function* () {
    const requests: Array<{
      readonly method: string;
      readonly url: string;
      readonly body: string;
    }> = [];
    const trusted = yield* resolveAuldricRelayTrustAnchorWith(
      {
        configuredRelayUrl: "https://RELAY.example.test:443/",
        httpClient: metadataClient({
          requests,
          relayIssuer: "https://ISSUER.example.test:443///",
        }),
      },
      payload,
    );

    expect(trusted).toMatchObject({
      relayUrl: "https://relay.example.test",
      relayIssuer: "https://issuer.example.test",
      cloudUserId: "user_123",
      environmentCredential: "environment-credential",
    });
    expect(trusted.cloudMintPublicKeyFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(requests).toEqual([
      {
        method: "GET",
        url: "https://relay.example.test/.well-known/t3-connect-relay",
        body: "Empty",
      },
    ]);
    expect(requests[0]?.url).not.toContain(payload.cloudUserId);
    expect(requests[0]?.url).not.toContain(payload.environmentCredential);
  }),
);

it.effect("rejects a caller-installed mint key even when that caller can sign proofs", () =>
  Effect.gen(function* () {
    const attacker = NodeCrypto.generateKeyPairSync("ed25519", {
      privateKeyEncoding: { format: "pem", type: "pkcs8" },
      publicKeyEncoding: { format: "pem", type: "spki" },
    });
    const result = yield* resolveAuldricRelayTrustAnchorWith(
      {
        configuredRelayUrl: payload.relayUrl,
        httpClient: metadataClient(),
      },
      { ...payload, cloudMintPublicKey: attacker.publicKey },
    ).pipe(Effect.result);

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure._tag).toBe("EnvironmentHttpBadRequestError");
    }
  }),
);

it.effect("rejects a different transport origin before making the metadata request", () =>
  Effect.gen(function* () {
    const requests: Array<{
      readonly method: string;
      readonly url: string;
      readonly body: string;
    }> = [];
    const result = yield* resolveAuldricRelayTrustAnchorWith(
      {
        configuredRelayUrl: payload.relayUrl,
        httpClient: metadataClient({ requests }),
      },
      { ...payload, relayUrl: "https://relay.example.test:444" },
    ).pipe(Effect.result);

    expect(Result.isFailure(result)).toBe(true);
    expect(requests).toEqual([]);
  }),
);

it.effect("fails closed on redirects, malformed metadata, or a mismatched issuer", () =>
  Effect.gen(function* () {
    const redirected = yield* resolveAuldricRelayTrustAnchorWith(
      {
        configuredRelayUrl: payload.relayUrl,
        httpClient: metadataClient({ status: 302 }),
      },
      payload,
    ).pipe(Effect.result);
    const malformed = yield* resolveAuldricRelayTrustAnchorWith(
      {
        configuredRelayUrl: payload.relayUrl,
        httpClient: HttpClient.make((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ schemaVersion: 2 }))),
        ),
      },
      payload,
    ).pipe(Effect.result);
    const wrongIssuer = yield* resolveAuldricRelayTrustAnchorWith(
      {
        configuredRelayUrl: payload.relayUrl,
        httpClient: metadataClient({ relayIssuer: "https://other-issuer.example.test" }),
      },
      payload,
    ).pipe(Effect.result);

    expect(Result.isFailure(redirected)).toBe(true);
    expect(Result.isFailure(malformed)).toBe(true);
    expect(Result.isFailure(wrongIssuer)).toBe(true);
  }),
);
