import { assert, describe, it } from "@effect/vitest";

import { MarketingCanonicalVersion } from "./canonical.ts";
import { MarketingCanonicalRevisionId, MarketingSourceId } from "./identity.ts";
import {
  createMarketingArtifactRegistrySnapshot,
  type MarketingWorkflowArtifactPayload,
} from "./workflowArtifact.ts";
import {
  getMarketingArtifactDefinition,
  type MarketingArtifactFieldDefinition,
} from "./workflowCatalog.ts";
import type { MarketingArtifactTypedValue } from "./workflowValue.ts";
import { prepareMarketingWorkflowTransactionValidation } from "./workflowTransaction.ts";

const source = {
  sourceId: MarketingSourceId.make("msrc_123e4567-e89b-42d3-a456-426614174000"),
  revision: {
    revisionId: MarketingCanonicalRevisionId.make("mcrv_123e4567-e89b-42d3-a456-426614174001"),
    version: MarketingCanonicalVersion.make(1),
  },
};

const typedValueForDefinition = (
  profileKey: string,
  field: MarketingArtifactFieldDefinition,
): MarketingArtifactTypedValue => {
  if (field.value.kind === "enum") {
    return {
      kind: "enum",
      enumerationKey: `${profileKey}/${field.key}`,
      value: field.value.values[0]!,
    };
  }
  if (field.value.kind !== "text") {
    throw new Error(`Unexpected transaction fixture field ${field.key}.`);
  }
  return { kind: "text", value: `${field.label} fixture` };
};

describe("Marketing workflow transaction contract", () => {
  it("has no permissive adapter and rejects a non-artifact before preparing reads", () => {
    const result = prepareMarketingWorkflowTransactionValidation(
      {},
      {
        canonicalSourceLineage: [source],
        artifactDefinition: {
          key: "marketing/artifact/step/not-registered" as never,
          version: MarketingCanonicalVersion.make(1),
        },
        artifactSchema: {
          key: "marketing/artifact/dashboard" as never,
          version: MarketingCanonicalVersion.make(1),
        },
      },
    );
    assert.equal(result.valid, false);
  });

  it("prepares exact immutable reads for a future transaction-bound integration", () => {
    const artifact = getMarketingArtifactDefinition(
      "ms_1_alignment_1_3_vision_statement_worksheet",
    );
    if (artifact?.kind !== "step") throw new Error("Missing transaction test profile.");
    const payload = {
      kind: "marketing-workflow-artifact",
      payloadVersion: 1,
      artifactDefinitionKey: artifact.key,
      registrySnapshot: createMarketingArtifactRegistrySnapshot(artifact),
      title: artifact.title,
      summary: "The registered vision brief.",
      decisions: [
        {
          key: "vision-decision",
          headline: "Use the documented vision.",
          recommendation: "Carry it into the strategy decision.",
          rationale: ["The workspace source is explicit."],
          evidenceClaimKeys: ["vision-evidence"],
          assumptionKeys: [],
          decisionRuleKeys: [],
          confidence: "high",
        },
      ],
      evidenceClaims: [
        {
          key: "vision-evidence",
          claim: "The source states the organization vision.",
          sources: [source],
          strength: "direct",
          relation: "support",
          confidence: "high",
          affectedFieldPaths: [`extension.records[0].fields.${artifact.fields[0]!.key}`],
          counterEvidenceClaimKeys: [],
        },
      ],
      assumptions: [],
      dependencies: [],
      calculations: [],
      decisionRules: [],
      risks: [],
      missingInputs: [],
      nextActions: [
        {
          key: "review-vision",
          action: "Review the vision brief.",
          owner: { key: "marketing-lead", label: "Marketing lead", kind: "role" },
          output: "Reviewed vision brief",
          completionPoint: "Review recorded",
          successSignal: "Decision is explicit",
          dependencyKeys: [],
        },
      ],
      extension: {
        schemaKey: artifact.extension.key,
        schemaVersion: 1,
        records: [
          {
            key: "vision-record",
            title: "Vision",
            fields: Object.fromEntries(
              artifact.fields.map((field) => [
                field.key,
                typedValueForDefinition(artifact.key, field),
              ]),
            ),
            evidenceClaimKeys: ["vision-evidence"],
            assumptionKeys: [],
          },
        ],
      },
      familyPayload: {
        family: "document-brief",
        formatVersion: 1,
        executiveSummary: "The source-qualified vision.",
        sections: [
          {
            key: "vision-section",
            heading: "Vision",
            body: "The documented vision and implications.",
            evidenceClaimKeys: ["vision-evidence"],
            decisionKeys: ["vision-decision"],
          },
        ],
      },
    } satisfies MarketingWorkflowArtifactPayload;
    const result = prepareMarketingWorkflowTransactionValidation(payload, {
      canonicalSourceLineage: [source],
      artifactDefinition: artifact.definition,
      artifactSchema: artifact.schema,
    });
    assert.equal(result.valid, true);
    if (!result.valid) return;
    assert.equal(result.request.transactionRequirement, "same-begin-immediate-as-canonical-write");
    assert.equal(Object.isFrozen(result.request), true);
    assert.equal(Object.isFrozen(result.request.payload), true);
    assert.equal(Object.isFrozen(result.request.sourceFloor), true);
    assert.equal(result.request.registryBodySha256, payload.registrySnapshot.bodySha256);
    assert.deepStrictEqual(result.request.sourceReads, [
      {
        source,
        acceptedKinds: ["workspace-document", "previous-artifact", "manual-answer"],
        freshnessPolicy: "current-or-explicitly-stale",
      },
    ]);
    assert.deepStrictEqual(result.request.childReads, []);
  });
});
