// @effect-diagnostics nodeBuiltinImport:off - validates an independently fetched relay key at the native server boundary.
import {
  EnvironmentHttpBadRequestError,
  EnvironmentHttpInternalServerError,
} from "@t3tools/contracts";
import { RelayTrustMetadata, type RelayEnvironmentConfigRequest } from "@t3tools/contracts/relay";
import { normalizeConnectCloudIssuer } from "@t3tools/shared/connectAuth";
import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/unstable/http";

import {
  canonicalizeEd25519PublicKey,
  type NormalizedAuldricConnectNativeLinkMaterial,
  normalizeAuldricConnectNativeLinkMaterial,
} from "../auth/AuldricConnectLinkState.ts";
import { relayUrlConfig } from "./publicConfig.ts";

export const RELAY_TRUST_METADATA_PATH = "/.well-known/t3-connect-relay";
const RELAY_TRUST_METADATA_TIMEOUT = "5 seconds";

const badRelayTrustMetadata = () =>
  new EnvironmentHttpBadRequestError({
    message: "Relay configuration does not match the configured relay trust metadata.",
  });

const unavailableRelayTrustMetadata = (_cause: unknown) =>
  new EnvironmentHttpInternalServerError({
    message: "Could not verify T3 Connect relay trust metadata.",
  });

export interface AuldricRelayTrustAnchorDependencies {
  readonly httpClient: HttpClient.HttpClient;
  readonly configuredRelayUrl: string;
}

export const resolveAuldricRelayTrustAnchorWith = Effect.fn("AuldricRelayTrustAnchor.resolveWith")(
  function* (
    dependencies: AuldricRelayTrustAnchorDependencies,
    payload: RelayEnvironmentConfigRequest,
  ): Effect.fn.Return<
    NormalizedAuldricConnectNativeLinkMaterial,
    EnvironmentHttpBadRequestError | EnvironmentHttpInternalServerError
  > {
    const configuredRelayUrl = normalizeSecureRelayUrl(dependencies.configuredRelayUrl);
    const requestedRelayUrl = normalizeSecureRelayUrl(payload.relayUrl);
    if (
      configuredRelayUrl === null ||
      requestedRelayUrl === null ||
      requestedRelayUrl !== configuredRelayUrl
    ) {
      return yield* badRelayTrustMetadata();
    }

    const metadata = yield* HttpClientRequest.get(
      `${configuredRelayUrl}${RELAY_TRUST_METADATA_PATH}`,
    ).pipe(
      dependencies.httpClient.execute,
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(RelayTrustMetadata)),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.timeout(RELAY_TRUST_METADATA_TIMEOUT),
      Effect.mapError(unavailableRelayTrustMetadata),
    );
    const metadataIssuer = normalizeConnectCloudIssuer(metadata.relayIssuer);
    const forwardedIssuer = normalizeConnectCloudIssuer(payload.relayIssuer ?? payload.relayUrl);
    const metadataKey = canonicalizeEd25519PublicKey(metadata.cloudMintPublicKey);
    const forwardedKey = canonicalizeEd25519PublicKey(payload.cloudMintPublicKey);
    if (
      metadataIssuer === null ||
      forwardedIssuer === null ||
      metadataKey === null ||
      forwardedKey === null ||
      forwardedIssuer !== metadataIssuer ||
      forwardedKey.fingerprint !== metadataKey.fingerprint
    ) {
      return yield* badRelayTrustMetadata();
    }

    const material = normalizeAuldricConnectNativeLinkMaterial({
      relayUrl: configuredRelayUrl,
      relayIssuer: metadataIssuer,
      cloudUserId: payload.cloudUserId,
      environmentCredential: payload.environmentCredential,
      cloudMintPublicKey: metadataKey.pem,
    });
    if (material === null) return yield* badRelayTrustMetadata();
    return material;
  },
);

export class AuldricRelayTrustAnchor extends Context.Service<
  AuldricRelayTrustAnchor,
  {
    readonly resolve: (
      payload: RelayEnvironmentConfigRequest,
    ) => Effect.Effect<
      NormalizedAuldricConnectNativeLinkMaterial,
      EnvironmentHttpBadRequestError | EnvironmentHttpInternalServerError
    >;
  }
>()("t3/cloud/AuldricRelayTrustAnchor") {}

export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  return AuldricRelayTrustAnchor.of({
    resolve: (payload) =>
      relayUrlConfig.pipe(
        Effect.mapError(unavailableRelayTrustMetadata),
        Effect.flatMap((configuredRelayUrl) =>
          resolveAuldricRelayTrustAnchorWith({ httpClient, configuredRelayUrl }, payload),
        ),
      ),
  });
});

export const layer = Layer.effect(AuldricRelayTrustAnchor, make);
