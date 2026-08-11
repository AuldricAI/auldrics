import { assert, describe, it } from "@effect/vitest";

import {
  MarketingCanonicalRevisionId,
  MarketingArtifactId,
  MarketingSourceId,
} from "./identity.ts";
import { MarketingCanonicalVersion } from "./canonical.ts";
import {
  assessMarketingArtifactReadiness,
  buildMarketingStageRollup,
  createMarketingArtifactProjectionPayload,
  createMarketingArtifactRegistrySnapshot,
  type MarketingArtifactFieldValue,
  type MarketingChildRollupInput,
  type MarketingWorkflowArtifactPayload,
  projectMarketingArtifactView,
  validateMarketingArtifactProjectionPayload,
  validateMarketingWorkflowArtifactPayload,
} from "./workflowArtifact.ts";
import {
  getMarketingArtifactDefinition,
  getMarketingWorkflowStageDefinition,
  type MarketingArtifactDefinition,
} from "./workflowCatalog.ts";

const uuid = (value: number): string =>
  `223e4567-e89b-42d3-a456-${String(value).padStart(12, "0")}`;

const sourceLineage = (value = 1) => ({
  sourceId: MarketingSourceId.make(`msrc_${uuid(value)}`),
  revision: {
    revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(value + 100)}`),
    version: MarketingCanonicalVersion.make(1),
  },
});

const valueFor = (valueType: string): MarketingArtifactFieldValue => {
  if (["number", "money", "percentage"].includes(valueType)) return 1;
  if (valueType === "date") return "2032-04-05";
  if (valueType === "duration") return "2 weeks";
  return "example";
};

const payloadFor = (
  definition: MarketingArtifactDefinition,
  options: {
    readonly rollup?: MarketingWorkflowArtifactPayload["stepArtifactRollup"];
    readonly source?: ReturnType<typeof sourceLineage>;
  } = {},
): MarketingWorkflowArtifactPayload => {
  const source = options.source ?? sourceLineage();
  return {
    kind: "marketing-workflow-artifact",
    payloadVersion: 1,
    artifactDefinitionKey: definition.key,
    registrySnapshot: createMarketingArtifactRegistrySnapshot(definition),
    title: definition.title,
    summary: "A source-qualified artifact summary.",
    sourceCoverage: {
      sources: [
        {
          source,
          capability: "workspace-document",
          freshness: "current",
        },
      ],
      missingRequirements: [],
    },
    assumptions: [],
    risks: [],
    missingInputs: [],
    nextActions: [
      {
        key: "review-output",
        action: "Review the artifact",
        owner: "Marketing lead",
        completionPoint: "Review is recorded",
        successSignal: "The next decision is explicit",
      },
    ],
    members: [
      {
        key: "primary",
        title: "Primary finding",
        fields: Object.fromEntries(
          definition.fields.map(({ key, valueType }) => [key, valueFor(valueType)]),
        ),
        evidenceRevisionIds: [source.revision.revisionId],
        assumptionKeys: [],
      },
    ],
    ...(definition.kind === "parent" ? { stepArtifactRollup: options.rollup ?? [] } : {}),
  };
};

const definition = (key: string): MarketingArtifactDefinition => {
  const value = getMarketingArtifactDefinition(key);
  if (value === undefined) throw new Error(`Missing test definition ${key}`);
  return value;
};

describe("Marketing workflow artifacts", () => {
  it("accepts a current exact child payload and projects its registered family view", () => {
    const child = definition("ms_1_alignment_1_1_balanced_scorecard_strategy_map");
    const source = sourceLineage();
    const payload = payloadFor(child, { source });
    const validation = validateMarketingWorkflowArtifactPayload(payload, {
      canonicalSourceLineage: [source],
      expectedDefinition: child.definition,
      expectedSchema: child.schema,
    });
    assert.equal(validation.valid, true);
    assert.equal(assessMarketingArtifactReadiness(payload).status, "ready-for-review");

    const projection = projectMarketingArtifactView(payload);
    assert.equal(projection.valid, true);
    if (!projection.valid) return;
    assert.equal(projection.view.projectionKind, "relationship-canvas");
    assert.deepStrictEqual(
      projection.view.members[0]?.cells.map(({ key }) => key),
      child.fields.map(({ key }) => key),
    );
  });

  it("fails closed on extra fields, wrong value types, and unqualified claims", () => {
    const child = definition("ms_1_alignment_1_1_balanced_scorecard_strategy_map");
    const payload = payloadFor(child);
    const member = payload.members[0]!;
    const withExtraField = {
      ...payload,
      members: [{ ...member, fields: { ...member.fields, invented: "unsupported" } }],
    };
    const withWrongValue = {
      ...payload,
      members: [{ ...member, fields: { ...member.fields, target: "not-a-number" } }],
    };
    const unqualified = {
      ...payload,
      members: [{ ...member, evidenceRevisionIds: [], assumptionKeys: [] }],
    };
    assert.deepStrictEqual(validateMarketingWorkflowArtifactPayload(withExtraField).valid, false);
    assert.deepStrictEqual(validateMarketingWorkflowArtifactPayload(withWrongValue).valid, false);
    const unqualifiedResult = validateMarketingWorkflowArtifactPayload(unqualified);
    assert.equal(unqualifiedResult.valid, false);
    if (unqualifiedResult.valid) return;
    assert.ok(unqualifiedResult.issues.some(({ code }) => code === "member-claim-unqualified"));
  });

  it("rejects phantom source lineage and a changed registry snapshot", () => {
    const child = definition("ms_1_alignment_1_1_balanced_scorecard_strategy_map");
    const payload = payloadFor(child);
    const wrongLineage = sourceLineage(20);
    const lineageResult = validateMarketingWorkflowArtifactPayload(payload, {
      canonicalSourceLineage: [wrongLineage],
    });
    assert.equal(lineageResult.valid, false);
    if (!lineageResult.valid) {
      assert.ok(lineageResult.issues.some(({ code }) => code === "source-lineage-mismatch"));
    }

    const changedSnapshot = {
      ...payload,
      registrySnapshot: {
        ...payload.registrySnapshot,
        artifactDefinition: {
          ...payload.registrySnapshot.artifactDefinition,
          title: "Changed title",
        },
      },
    };
    const snapshotResult = validateMarketingWorkflowArtifactPayload(changedSnapshot);
    assert.equal(snapshotResult.valid, false);
    if (!snapshotResult.valid) {
      assert.ok(snapshotResult.issues.some(({ code }) => code === "registry-snapshot-mismatch"));
    }

    const historicallyTampered = {
      ...payload,
      registrySnapshot: {
        ...payload.registrySnapshot,
        artifactDefinition: {
          ...payload.registrySnapshot.artifactDefinition,
          renderer: {
            ...payload.registrySnapshot.artifactDefinition.renderer,
            key: "marketing/renderer/plan",
          },
        },
      },
    };
    const historicalResult = validateMarketingWorkflowArtifactPayload(historicallyTampered, {
      mode: "historical-read",
    });
    assert.equal(historicalResult.valid, false);
    if (!historicalResult.valid) {
      assert.ok(historicalResult.issues.some(({ code }) => code === "registry-snapshot-mismatch"));
    }
  });

  it("keeps missing, stale, and unknown source states explicit", () => {
    const child = definition("ms_2_analysis_2_1_key_marketing_metrics_dashboard");
    const payload = payloadFor(child);
    const member = payload.members[0]!;
    const withoutSources = {
      ...payload,
      sourceCoverage: { sources: [], missingRequirements: ["current analytics"] },
      assumptions: [
        {
          key: "analytics-pending",
          statement: "The baseline remains an assumption until analytics are supplied.",
        },
      ],
      members: [
        {
          ...member,
          evidenceRevisionIds: [],
          assumptionKeys: ["analytics-pending"],
        },
      ],
    };
    assert.equal(validateMarketingWorkflowArtifactPayload(withoutSources).valid, true);
    assert.equal(assessMarketingArtifactReadiness(withoutSources).status, "needs-sources");

    const stale = {
      ...payload,
      sourceCoverage: {
        ...payload.sourceCoverage,
        sources: payload.sourceCoverage.sources.map((source) => ({
          ...source,
          freshness: "stale" as const,
        })),
      },
    };
    assert.equal(assessMarketingArtifactReadiness(stale).status, "stale");

    const unknown = {
      ...payload,
      sourceCoverage: {
        ...payload.sourceCoverage,
        sources: payload.sourceCoverage.sources.map((source) => ({
          ...source,
          freshness: "unknown" as const,
        })),
      },
    };
    assert.equal(assessMarketingArtifactReadiness(unknown).status, "stale");
  });

  it("makes missing required children block completeness while optional absence stays visible", () => {
    const stage = getMarketingWorkflowStageDefinition("gtm", "positioning_product_strategy");
    assert.ok(stage);
    const partial = buildMarketingStageRollup("gtm", "positioning_product_strategy", []);
    assert.equal(partial.valid, true);
    if (!partial.valid) return;
    assert.equal(partial.rollup.complete, false);
    assert.equal(partial.rollup.status, "incomplete");
    assert.equal(partial.rollup.entries.length, 9);

    const children: MarketingChildRollupInput[] = stage.stepDefinitionKeys.flatMap(
      (stepDefinitionKey, index) => {
        const child = definition(stepDefinitionKey);
        if (child.kind !== "step" || child.requirement === "optional") return [];
        return [
          {
            stepDefinitionKey,
            artifact: {
              artifactId: MarketingArtifactId.make(`mart_${uuid(index + 300)}`),
              revision: {
                revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(index + 400)}`),
                version: MarketingCanonicalVersion.make(1),
              },
            },
            readiness: "ready-for-review" as const,
            hasAcceptedReview: true,
          },
        ];
      },
    );
    const complete = buildMarketingStageRollup("gtm", "positioning_product_strategy", children);
    assert.equal(complete.valid, true);
    if (!complete.valid) return;
    assert.equal(complete.rollup.complete, true);
    assert.equal(complete.rollup.status, "decision-ready");
    assert.deepStrictEqual(
      complete.rollup.entries
        .filter(({ requirement }) => requirement === "optional")
        .map(({ readiness }) => readiness),
      ["missing", "missing"],
    );

    const optionalKey = stage.stepDefinitionKeys.find((stepDefinitionKey) => {
      const candidate = getMarketingArtifactDefinition(stepDefinitionKey);
      return candidate?.kind === "step" && candidate.requirement === "optional";
    });
    assert.ok(optionalKey);
    const presentButStaleOptional = buildMarketingStageRollup(
      "gtm",
      "positioning_product_strategy",
      [
        ...children,
        {
          stepDefinitionKey: optionalKey,
          artifact: {
            artifactId: MarketingArtifactId.make(`mart_${uuid(450)}`),
            revision: {
              revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(451)}`),
              version: MarketingCanonicalVersion.make(1),
            },
          },
          readiness: "stale",
          hasAcceptedReview: true,
        },
      ],
    );
    assert.equal(presentButStaleOptional.valid, true);
    if (presentButStaleOptional.valid) {
      assert.equal(presentButStaleOptional.rollup.complete, true);
      assert.equal(presentButStaleOptional.rollup.status, "partial");
    }
  });

  it("requires an exact full child rollup before a parent can become decision-ready", () => {
    const stage = getMarketingWorkflowStageDefinition("marketing-strategy", "alignment");
    assert.ok(stage);
    const children: MarketingChildRollupInput[] = stage.stepDefinitionKeys.map(
      (stepDefinitionKey, index) => ({
        stepDefinitionKey,
        artifact: {
          artifactId: MarketingArtifactId.make(`mart_${uuid(index + 500)}`),
          revision: {
            revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(index + 600)}`),
            version: MarketingCanonicalVersion.make(1),
          },
        },
        readiness: "ready-for-review",
        hasAcceptedReview: true,
      }),
    );
    const rollup = buildMarketingStageRollup("marketing-strategy", "alignment", children);
    assert.equal(rollup.valid, true);
    if (!rollup.valid) return;
    const parent = definition(stage.parentArtifactDefinitionKey);
    const payload = payloadFor(parent, { rollup: rollup.rollup.entries });
    assert.equal(validateMarketingWorkflowArtifactPayload(payload).valid, true);
    assert.equal(assessMarketingArtifactReadiness(payload).status, "decision-ready");

    const withoutChild = { ...payload, stepArtifactRollup: payload.stepArtifactRollup?.slice(1) };
    const invalid = validateMarketingWorkflowArtifactPayload(withoutChild);
    assert.equal(invalid.valid, false);
    if (!invalid.valid) {
      assert.ok(invalid.issues.some(({ code }) => code === "rollup-membership-mismatch"));
    }
  });

  it("reproduces and validates a saved projection from the embedded historical snapshot", () => {
    const child = definition("ms_2_analysis_2_1_key_marketing_metrics_dashboard");
    const payload = payloadFor(child);
    const projection = createMarketingArtifactProjectionPayload(payload);
    assert.equal(projection.valid, true);
    if (!projection.valid) return;
    assert.equal(
      validateMarketingArtifactProjectionPayload(projection.payload, payload).valid,
      true,
    );
    const changed = {
      ...projection.payload,
      view: { ...projection.payload.view, summary: "A different projection" },
    };
    assert.equal(validateMarketingArtifactProjectionPayload(changed, payload).valid, false);
  });
});
