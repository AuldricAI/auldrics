// @effect-diagnostics nodeBuiltinImport:off - canonicalizes the native Connect key and hashes local link state at the server boundary.
import * as NodeCrypto from "node:crypto";

import { normalizeConnectCloudIssuer } from "@t3tools/shared/connectAuth";
import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const LINK_FINGERPRINT_DOMAIN = "auldric-marketing-connect-link:v1";
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SHA256_FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/u;

export interface AuldricConnectNativeLinkMaterial {
  readonly relayUrl: string;
  readonly relayIssuer: string;
  readonly cloudUserId: string;
  readonly environmentCredential: string;
  readonly cloudMintPublicKey: string;
}

export interface NormalizedAuldricConnectNativeLinkMaterial extends AuldricConnectNativeLinkMaterial {
  readonly cloudMintPublicKeyFingerprint: string;
}

export const AuldricConnectLinkEpoch = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  generation: Schema.String.check(Schema.isPattern(UUID_V4_PATTERN)),
  fingerprint: Schema.String.check(Schema.isPattern(SHA256_FINGERPRINT_PATTERN)),
});
export type AuldricConnectLinkEpoch = typeof AuldricConnectLinkEpoch.Type;

const AuldricConnectLinkEpochJson = Schema.fromJsonString(AuldricConnectLinkEpoch);
const decodeLinkEpoch = Schema.decodeUnknownOption(AuldricConnectLinkEpoch);
const encodeLinkEpochJson = Schema.encodeSync(AuldricConnectLinkEpochJson);
const decodeLinkEpochJson = Schema.decodeUnknownOption(AuldricConnectLinkEpochJson);

function updateLengthPrefixed(hash: NodeCrypto.Hash, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  const length = Buffer.allocUnsafe(8);
  length.writeBigUInt64BE(BigInt(bytes.byteLength));
  hash.update(length);
  hash.update(bytes);
}

export function canonicalizeEd25519PublicKey(value: string): {
  readonly pem: string;
  readonly fingerprint: string;
} | null {
  try {
    const key = NodeCrypto.createPublicKey(value.replaceAll("\\n", "\n"));
    if (key.asymmetricKeyType !== "ed25519") return null;
    const der = key.export({ format: "der", type: "spki" });
    return {
      pem: key.export({ format: "pem", type: "spki" }).toString(),
      fingerprint: `sha256:${NodeCrypto.createHash("sha256").update(der).digest("hex")}`,
    };
  } catch {
    return null;
  }
}

export function normalizeAuldricConnectNativeLinkMaterial(
  material: AuldricConnectNativeLinkMaterial,
): NormalizedAuldricConnectNativeLinkMaterial | null {
  const relayUrl = normalizeSecureRelayUrl(material.relayUrl);
  const relayIssuer = normalizeConnectCloudIssuer(material.relayIssuer);
  const key = canonicalizeEd25519PublicKey(material.cloudMintPublicKey);
  if (
    relayUrl === null ||
    relayIssuer === null ||
    key === null ||
    material.cloudUserId.length === 0 ||
    material.cloudUserId.trim() !== material.cloudUserId ||
    material.environmentCredential.length === 0 ||
    material.environmentCredential.trim() !== material.environmentCredential
  ) {
    return null;
  }
  return {
    relayUrl,
    relayIssuer,
    cloudUserId: material.cloudUserId,
    environmentCredential: material.environmentCredential,
    cloudMintPublicKey: key.pem,
    cloudMintPublicKeyFingerprint: key.fingerprint,
  };
}

export function fingerprintAuldricConnectNativeLink(
  material: NormalizedAuldricConnectNativeLinkMaterial,
): string {
  const hash = NodeCrypto.createHash("sha256");
  for (const field of [
    LINK_FINGERPRINT_DOMAIN,
    material.relayUrl,
    material.relayIssuer,
    material.cloudUserId,
    material.environmentCredential,
    material.cloudMintPublicKeyFingerprint,
  ]) {
    updateLengthPrefixed(hash, field);
  }
  return `sha256:${hash.digest("hex")}`;
}

export function makeAuldricConnectLinkEpoch(
  generation: string,
  material: NormalizedAuldricConnectNativeLinkMaterial,
): AuldricConnectLinkEpoch | null {
  return Option.getOrNull(
    decodeLinkEpoch({
      schemaVersion: 1,
      generation,
      fingerprint: fingerprintAuldricConnectNativeLink(material),
    }),
  );
}

export function encodeAuldricConnectLinkEpoch(epoch: AuldricConnectLinkEpoch): Uint8Array {
  return new TextEncoder().encode(encodeLinkEpochJson(epoch));
}

export function decodeAuldricConnectLinkEpoch(bytes: Uint8Array): AuldricConnectLinkEpoch | null {
  return Option.getOrNull(decodeLinkEpochJson(new TextDecoder().decode(bytes)));
}

export function matchesAuldricConnectLinkEpoch(
  epoch: AuldricConnectLinkEpoch,
  material: NormalizedAuldricConnectNativeLinkMaterial,
): boolean {
  return epoch.fingerprint === fingerprintAuldricConnectNativeLink(material);
}
