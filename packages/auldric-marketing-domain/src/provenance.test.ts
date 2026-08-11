import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  MarketingCanonicalKey,
  type MarketingCanonicalRecord,
  MarketingCanonicalRegistryKey,
  MarketingCanonicalVersion,
} from "./canonical.ts";
import {
  MarketingActorId,
  MarketingArtifactId,
  MarketingCanonicalRevisionId,
  MarketingDecisionId,
  MarketingOrganizationId,
  MarketingProjectId,
  MarketingWorkspaceId,
} from "./identity.ts";
import {
  makeMarketingHistoricalActorDisplay,
  normalizeMarketingAuditRationale,
  displayMarketingArtifactAuthorship,
  displayMarketingDecisionProvenance,
} from "./provenance.ts";

function uuid(suffix: number): string {
  return `823e4567-e89b-42d3-a456-${String(suffix).padStart(12, "0")}`;
}

const timestamp = DateTime.makeUnsafe("2035-01-02T03:04:05.000Z");

function canonicalRecord(kind: "artifact" | "decision", legacy = false): MarketingCanonicalRecord {
  const object =
    kind === "artifact"
      ? { kind, id: MarketingArtifactId.make(`mart_${uuid(1)}`) }
      : { kind, id: MarketingDecisionId.make(`mdec_${uuid(2)}`) };
  return {
    object,
    canonicalKey: MarketingCanonicalKey.make(`${kind}s/provenance`),
    version: MarketingCanonicalVersion.make(1),
    revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(kind === "artifact" ? 3 : 4)}`),
    schema: {
      key: MarketingCanonicalRegistryKey.make(`${kind}/basic`),
      version: MarketingCanonicalVersion.make(1),
    },
    scope: {},
    actorId: MarketingActorId.make(`mact_${uuid(5)}`),
    actorRole: legacy ? "legacy-unrecorded" : "approver",
    createdAt: timestamp,
    updatedAt: timestamp,
    payload: { value: "immutable" },
    facts: [],
    sourceLineage: [],
    artifactReferences: [],
    reviewReferences: [],
    decisionReferences: [],
  };
}

describe("Marketing provenance projections", () => {
  it("normalizes rationale and labels plain-record authorship as unverified display", () => {
    assert.equal(normalizeMarketingAuditRationale("  Cafe\u0301\r\nreason  "), "Café\nreason");
    const record = canonicalRecord("artifact");
    const receipt = displayMarketingArtifactAuthorship(record);
    assert.deepEqual(receipt, {
      kind: "artifact-authorship-display",
      capacity: "author",
      subject: {
        artifactId: record.object.id,
        revision: { revisionId: record.revisionId, version: record.version },
      },
      verification: "unverified-display",
      actorId: record.actorId,
      actorRole: record.actorRole,
      occurredAt: record.updatedAt,
    });
    assert.throws(() => normalizeMarketingAuditRationale(" \r\n "));
  });

  it("never treats legacy-unrecorded decision history as approval proof", () => {
    const current = displayMarketingDecisionProvenance(canonicalRecord("decision"));
    const legacy = displayMarketingDecisionProvenance(canonicalRecord("decision", true));
    assert.equal(current.approvalProof, "unverified");
    assert.equal(legacy.approvalProof, "historical-only");
  });

  it.effect(
    "uses injected current labels and safe fallback text after revocation or deletion",
    () =>
      Effect.gen(function* () {
        const record = canonicalRecord("decision", true);
        const provenance = displayMarketingDecisionProvenance(record);
        const selection = {
          organizationId: MarketingOrganizationId.make(`morg_${uuid(6)}`),
          projectId: MarketingProjectId.make(`mprj_${uuid(7)}`),
          workspaceId: MarketingWorkspaceId.make(`mwsp_${uuid(8)}`),
        };
        const current = makeMarketingHistoricalActorDisplay<object, never>({
          resolveCurrentMember: () => Effect.succeed({ state: "current", label: "  Priya  " }),
        });
        const revoked = makeMarketingHistoricalActorDisplay<object, never>({
          resolveCurrentMember: () => Effect.succeed({ state: "revoked" }),
        });
        assert.deepInclude(yield* current({ requestAuthority: {}, selection, provenance }), {
          label: "Priya",
          membership: "current",
          approvalProof: "historical-only",
        });
        const historical = yield* revoked({ requestAuthority: {}, selection, provenance });
        assert.equal(historical.label, "Former or unavailable teammate");
        assert.equal(historical.membership, "former-or-unavailable");
        assert.equal(historical.actorId, provenance.actorId);
        assert.equal(historical.occurredAt, provenance.occurredAt);
      }),
  );
});
