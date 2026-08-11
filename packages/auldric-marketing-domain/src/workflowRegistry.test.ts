import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { MarketingCanonicalKey, MarketingCanonicalVersion } from "./canonical.ts";
import { MarketingCanonicalValidationError } from "./canonicalErrors.ts";
import type { MarketingCanonicalRegistryWriteContext } from "./canonicalStore.ts";
import {
  MarketingArtifactId,
  MarketingCanonicalRevisionId,
  MarketingSourceId,
} from "./identity.ts";
import {
  createMarketingArtifactRegistrySnapshot,
  type MarketingArtifactFieldValue,
  type MarketingWorkflowArtifactPayload,
} from "./workflowArtifact.ts";
import { getMarketingArtifactDefinition } from "./workflowCatalog.ts";
import { makeMarketingWorkflowRegistryHandler } from "./workflowRegistry.ts";

const uuid = (value: number): string =>
  `323e4567-e89b-42d3-a456-${String(value).padStart(12, "0")}`;

const valueFor = (valueType: string): MarketingArtifactFieldValue => {
  if (["number", "money", "percentage"].includes(valueType)) return 1;
  if (valueType === "date") return "2032-04-05";
  if (valueType === "duration") return "1 week";
  return "example";
};

const setup = () => {
  const definition = getMarketingArtifactDefinition(
    "ms_1_alignment_1_1_balanced_scorecard_strategy_map",
  );
  if (definition?.kind !== "step") throw new Error("Missing workflow registry test definition");
  const source = {
    sourceId: MarketingSourceId.make(`msrc_${uuid(1)}`),
    revision: {
      revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(2)}`),
      version: MarketingCanonicalVersion.make(1),
    },
  };
  const payload: MarketingWorkflowArtifactPayload = {
    kind: "marketing-workflow-artifact",
    payloadVersion: 1,
    artifactDefinitionKey: definition.key,
    registrySnapshot: createMarketingArtifactRegistrySnapshot(definition),
    title: definition.title,
    summary: "Source-qualified strategy map.",
    sourceCoverage: {
      sources: [{ source, capability: "workspace-document", freshness: "current" }],
      missingRequirements: [],
    },
    assumptions: [],
    risks: [],
    missingInputs: [],
    nextActions: [
      {
        key: "review",
        action: "Review",
        owner: "Marketing lead",
        completionPoint: "Review recorded",
        successSignal: "Decision explicit",
      },
    ],
    members: [
      {
        key: "primary",
        title: "Primary",
        fields: Object.fromEntries(
          definition.fields.map(({ key, valueType }) => [key, valueFor(valueType)]),
        ),
        evidenceRevisionIds: [source.revision.revisionId],
        assumptionKeys: [],
      },
    ],
  };
  const context: MarketingCanonicalRegistryWriteContext = {
    object: { kind: "artifact", id: MarketingArtifactId.make(`mart_${uuid(3)}`) },
    canonicalKey: MarketingCanonicalKey.make("workflow/alignment/strategy-map"),
    schema: definition.schema,
    definition: definition.definition,
    scope: {},
    sourceLineage: [source],
    reviewReferences: [],
    decisionReferences: [],
  };
  return { context, payload };
};

describe("Marketing workflow canonical registry handler", () => {
  it.effect("composes exact artifact validation and registry-derived facts", () =>
    Effect.gen(function* () {
      const { context, payload } = setup();
      let sourceVerifierCalled = false;
      let reviewVerifierCalled = false;
      let rollupVerifierCalled = false;
      const handler = makeMarketingWorkflowRegistryHandler({
        verifySourceCoverage: () => {
          sourceVerifierCalled = true;
          return Effect.void;
        },
        verifyReviewSignals: () => {
          reviewVerifierCalled = true;
          return Effect.void;
        },
        verifyChildRollup: () => {
          rollupVerifierCalled = true;
          return Effect.void;
        },
      });
      assert.equal(handler.handles(context), true);
      const validated = yield* handler.validatePayload(context, payload);
      assert.deepStrictEqual(validated, payload);
      assert.equal(sourceVerifierCalled, true);
      assert.equal(reviewVerifierCalled, true);
      assert.equal(rollupVerifierCalled, true);
      yield* handler.validateDefinition({ ...context, definition: context.definition! });
      const facts = yield* handler.projectFacts(context, validated);
      assert.deepStrictEqual(
        facts.map(({ key }) => key),
        [
          "marketing/artifact-definition",
          "marketing/artifact-readiness",
          "marketing/source-coverage",
          "marketing/review-reference-count",
        ],
      );
    }),
  );

  it.effect("cannot bypass a prerequisite verifier", () =>
    Effect.gen(function* () {
      const { context, payload } = setup();
      const handler = makeMarketingWorkflowRegistryHandler({
        verifySourceCoverage: () =>
          Effect.fail(
            new MarketingCanonicalValidationError({
              reason: "payload_schema_invalid",
              reference: "issue-9-verification-required",
            }),
          ),
        verifyReviewSignals: () => Effect.void,
        verifyChildRollup: () => Effect.void,
      });
      const result = yield* Effect.flip(handler.validatePayload(context, payload));
      assert.equal(result._tag, "MarketingCanonicalValidationError");
      assert.equal(result.reference, "issue-9-verification-required");
    }),
  );
});
