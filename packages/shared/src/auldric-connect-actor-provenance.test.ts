import { describe, expect, it } from "vite-plus/test";

import {
  encodeConnectCloudUserSessionSubject,
  isConnectCloudUserSessionSubject,
  normalizeConnectCloudIssuer,
  parseConnectCloudUserSessionSubject,
} from "./connectAuth.ts";

describe("Auldric Connect actor provenance", () => {
  it("round-trips the relay issuer and subject in a versioned payload", () => {
    const carrier = {
      issuer: "https://relay.example.test",
      subject: "user:eu/123",
      linkGeneration: "generation-1",
    };
    const sessionSubject = encodeConnectCloudUserSessionSubject(carrier);

    expect(sessionSubject).toBe(
      "t3-connect:cloud-user:v2:https%3A%2F%2Frelay%2Eexample%2Etest.user%3Aeu%2F123.generation-1",
    );
    expect(parseConnectCloudUserSessionSubject(sessionSubject)).toEqual(carrier);
    expect(isConnectCloudUserSessionSubject(sessionSubject)).toBe(true);
  });

  it("rejects empty, malformed, non-canonical, and unrelated payloads", () => {
    expect(() =>
      encodeConnectCloudUserSessionSubject({
        issuer: "",
        subject: "user_123",
        linkGeneration: "generation-1",
      }),
    ).toThrow("T3 Connect actor carrier must contain canonical non-empty values.");
    expect(() =>
      encodeConnectCloudUserSessionSubject({
        issuer: "https://relay.example.test",
        subject: "",
        linkGeneration: "generation-1",
      }),
    ).toThrow("T3 Connect actor carrier must contain canonical non-empty values.");
    expect(parseConnectCloudUserSessionSubject("t3-connect:cloud-user:v2:")).toBeNull();
    expect(parseConnectCloudUserSessionSubject("t3-connect:cloud-user:v2:relay-only")).toBeNull();
    expect(
      parseConnectCloudUserSessionSubject("t3-connect:cloud-user:v2:%.user_123.gen"),
    ).toBeNull();
    expect(
      parseConnectCloudUserSessionSubject(
        "t3-connect:cloud-user:v2:https%3A%2F%2Frelay.example%2Etest.user_123.gen",
      ),
    ).toBeNull();
    expect(parseConnectCloudUserSessionSubject("one-time-token")).toBeNull();
    expect(isConnectCloudUserSessionSubject("one-time-token")).toBe(false);
  });

  it("does not parse a signed envelope as its unsigned payload", () => {
    const payload = encodeConnectCloudUserSessionSubject({
      issuer: "https://relay.example.test",
      subject: "user_123",
      linkGeneration: "generation-1",
    });
    const signedSubject = `${payload}.server-signature`;

    expect(isConnectCloudUserSessionSubject(signedSubject)).toBe(true);
    expect(parseConnectCloudUserSessionSubject(signedSubject)).toBeNull();
  });

  it("canonicalizes HTTPS origins without merging distinct relay issuers", () => {
    expect(normalizeConnectCloudIssuer(" HTTPS://Relay.Example.Test:443/// ")).toBe(
      "https://relay.example.test",
    );
    expect(normalizeConnectCloudIssuer("https://relay.example.test:444/")).toBe(
      "https://relay.example.test:444",
    );
    expect(normalizeConnectCloudIssuer("https://relay.example.test/path")).toBeNull();
    expect(normalizeConnectCloudIssuer("http://relay.example.test")).toBeNull();
  });
});
