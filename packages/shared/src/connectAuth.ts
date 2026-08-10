import { readHashParams } from "./remote.ts";
import { normalizeSecureRelayUrl } from "./relayUrl.ts";

const CONNECT_AUTH_STATE_PARAM = "state";
const CONNECT_AUTH_CHALLENGE_PARAM = "challenge";
const CONNECT_AUTH_CODE_SEPARATOR = ".";
const CONNECT_CLOUD_USER_SESSION_SUBJECT_PREFIX = "t3-connect:cloud-user:v2:";

export const LEGACY_CONNECT_SESSION_SUBJECT = "cloud-connect";

const CONNECT_AUTHORIZE_PATH = "/connect";
const CONNECT_CALLBACK_PATH = "/connect/callback";

/**
 * The CLI prints URLs against this origin and the web bundle uses it to
 * decide whether it is the hosted deployment — the two must agree, so the
 * default lives here.
 */
export const DEFAULT_HOSTED_APP_URL = "https://app.t3.codes";

/**
 * Requested at authorize time by the hosted page and honored by the CLI's
 * token exchange; keep both sides on this single definition.
 */
export const CONNECT_OAUTH_SCOPES = ["openid", "profile", "email"] as const;

function encodeConnectCloudIdentityComponent(value: string): string {
  return encodeURIComponent(value).replaceAll(".", "%2E");
}

export interface ConnectCloudUserIdentity {
  readonly issuer: string;
  readonly subject: string;
}

export interface ConnectCloudActorCarrier extends ConnectCloudUserIdentity {
  readonly linkGeneration: string;
}

/** Canonical identity namespace used by Marketing actor provenance. */
export function normalizeConnectCloudIssuer(value: string): string | null {
  return normalizeSecureRelayUrl(value);
}

/** Classification only; authorization still requires the environment signature. */
export function isConnectCloudUserSessionSubject(subject: string): boolean {
  return subject.startsWith(CONNECT_CLOUD_USER_SESSION_SUBJECT_PREFIX);
}

/**
 * Carries relay-verified identity through the proof-bound Connect exchange
 * without creating a second identity system. This is only the canonical
 * payload; the environment signs it before creating the private session actor.
 */
export function encodeConnectCloudUserSessionSubject(carrier: ConnectCloudActorCarrier): string {
  const issuer = normalizeConnectCloudIssuer(carrier.issuer);
  if (
    issuer === null ||
    carrier.subject.length === 0 ||
    carrier.subject.trim() !== carrier.subject ||
    carrier.linkGeneration.length === 0 ||
    carrier.linkGeneration.trim() !== carrier.linkGeneration
  ) {
    throw new TypeError("T3 Connect actor carrier must contain canonical non-empty values.");
  }
  return `${CONNECT_CLOUD_USER_SESSION_SUBJECT_PREFIX}${encodeConnectCloudIdentityComponent(issuer)}.${encodeConnectCloudIdentityComponent(carrier.subject)}.${encodeConnectCloudIdentityComponent(carrier.linkGeneration)}`;
}

export function parseConnectCloudUserSessionSubject(
  sessionSubject: string,
): ConnectCloudActorCarrier | null {
  if (!sessionSubject.startsWith(CONNECT_CLOUD_USER_SESSION_SUBJECT_PREFIX)) {
    return null;
  }
  const encoded = sessionSubject.slice(CONNECT_CLOUD_USER_SESSION_SUBJECT_PREFIX.length);
  const firstSeparatorIndex = encoded.indexOf(".");
  const secondSeparatorIndex = encoded.indexOf(".", firstSeparatorIndex + 1);
  if (
    firstSeparatorIndex <= 0 ||
    secondSeparatorIndex <= firstSeparatorIndex + 1 ||
    secondSeparatorIndex === encoded.length - 1 ||
    encoded.indexOf(".", secondSeparatorIndex + 1) !== -1
  ) {
    return null;
  }
  const encodedIssuer = encoded.slice(0, firstSeparatorIndex);
  const encodedSubject = encoded.slice(firstSeparatorIndex + 1, secondSeparatorIndex);
  const encodedLinkGeneration = encoded.slice(secondSeparatorIndex + 1);
  try {
    const issuer = decodeURIComponent(encodedIssuer);
    const subject = decodeURIComponent(encodedSubject);
    const linkGeneration = decodeURIComponent(encodedLinkGeneration);
    const normalizedIssuer = normalizeConnectCloudIssuer(issuer);
    return normalizedIssuer === issuer &&
      subject.length > 0 &&
      subject.trim() === subject &&
      linkGeneration.length > 0 &&
      linkGeneration.trim() === linkGeneration &&
      encodeConnectCloudIdentityComponent(issuer) === encodedIssuer &&
      encodeConnectCloudIdentityComponent(subject) === encodedSubject &&
      encodeConnectCloudIdentityComponent(linkGeneration) === encodedLinkGeneration
      ? { issuer, subject, linkGeneration }
      : null;
  } catch {
    return null;
  }
}

export interface ConnectAuthorizeRequest {
  readonly state: string;
  readonly challenge: string;
}

/**
 * The URL a headless CLI prints for the user to open on a machine with a
 * browser. `state` and `code_challenge` ride the fragment so they never reach
 * the hosted app's server or CDN logs; neither is a secret.
 */
export function buildConnectAuthorizeRequestUrl(input: {
  readonly hostedAppUrl: string;
  readonly state: string;
  readonly challenge: string;
}): string {
  const url = new URL(CONNECT_AUTHORIZE_PATH, input.hostedAppUrl);
  url.hash = new URLSearchParams([
    [CONNECT_AUTH_STATE_PARAM, input.state],
    [CONNECT_AUTH_CHALLENGE_PARAM, input.challenge],
  ]).toString();
  return url.toString();
}

export function readConnectAuthorizeRequest(url: URL): ConnectAuthorizeRequest | null {
  const params = readHashParams(url);
  const state = params.get(CONNECT_AUTH_STATE_PARAM)?.trim() ?? "";
  const challenge = params.get(CONNECT_AUTH_CHALLENGE_PARAM)?.trim() ?? "";
  if (!state || !challenge) {
    return null;
  }
  return { state, challenge };
}

export function connectCallbackUrl(hostedAppUrl: string): string {
  return new URL(CONNECT_CALLBACK_PATH, hostedAppUrl).toString();
}

export function buildConnectClerkAuthorizeUrl(input: {
  readonly authorizationEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes: ReadonlyArray<string>;
  readonly state: string;
  readonly challenge: string;
}): string {
  const url = new URL(input.authorizationEndpoint);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", input.scopes.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export interface ConnectAuthCode {
  readonly code: string;
  readonly state: string;
}

/**
 * The single blob the hosted callback page displays and the CLI accepts.
 * Bundling `state` with the authorization code lets the CLI keep the loopback
 * flow's CSRF check without any backend: it verifies the returned state
 * matches the one it generated. Clerk authorization codes and the CLI's
 * base64url states never contain ".".
 */
export function encodeConnectAuthCode(input: ConnectAuthCode): string {
  return `${input.code}${CONNECT_AUTH_CODE_SEPARATOR}${input.state}`;
}

/**
 * Validates an out-of-band authorization code against the state of the request this process
 * generated. Returns the parsed code or a user-facing error message; both
 * the prompt's live validation and the authoritative post-prompt check go
 * through here so they cannot drift.
 */
export function checkConnectAuthCode(
  blob: string,
  expectedState: string,
): ConnectAuthCode | string {
  const parsed = parseConnectAuthCode(blob);
  if (parsed === null) {
    return "That does not look like a T3 Connect code. Copy the full code.";
  }
  if (parsed.state !== expectedState) {
    return "That code belongs to a different connect request. Open the URL above and try again.";
  }
  return parsed;
}

export function parseConnectAuthCode(blob: string): ConnectAuthCode | null {
  const trimmed = blob.trim();
  const separatorIndex = trimmed.lastIndexOf(CONNECT_AUTH_CODE_SEPARATOR);
  if (separatorIndex <= 0 || separatorIndex === trimmed.length - 1) {
    return null;
  }
  const code = trimmed.slice(0, separatorIndex);
  const state = trimmed.slice(separatorIndex + 1);
  return { code, state };
}
