// @effect-diagnostics nodeBuiltinImport:off - forgery repros recompute snapshot membership digests.
import * as NodeCrypto from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { MarketingCanonicalVersion } from "./canonical.ts";
import {
  MarketingArtifactId,
  MarketingCanonicalRevisionId,
  MarketingSourceId,
} from "./identity.ts";
import {
  assessMarketingArtifactContentReadiness,
  buildMarketingStageDecision,
  createMarketingArtifactProjectionPayload,
  createMarketingArtifactRegistrySnapshot,
  projectMarketingArtifactView,
  type MarketingChildRollupInput,
  type MarketingWorkflowArtifactPayload,
  validateMarketingArtifactProjectionPayload,
  validateMarketingArtifactRegistrySnapshot,
  validateMarketingWorkflowArtifactPayload,
} from "./workflowArtifact.ts";
import {
  getMarketingArtifactDefinition,
  getMarketingWorkflowStageDefinition,
  listMarketingStepArtifactDefinitions,
  type MarketingArtifactDefinition,
  type MarketingArtifactFieldDefinition,
} from "./workflowCatalog.ts";
import type {
  MarketingArtifactFamilyPayload,
  MarketingArtifactTypedValue,
} from "./workflowValue.ts";

const uuid = (value: number): string =>
  `223e4567-e89b-42d3-a456-${String(value).padStart(12, "0")}`;

const compareText = (left: string, right: string): number => {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
};

const canonicalJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Readonly<Record<string, unknown>>)
        .toSorted(([left], [right]) => compareText(left, right))
        .map(([key, child]) => [key, canonicalJson(child)]),
    );
  }
  return value;
};

const bodySha256 = (value: unknown): string =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify(canonicalJson(value)))
    .digest("hex");

const source = (value: number) => ({
  sourceId: MarketingSourceId.make(`msrc_${uuid(value)}`),
  revision: {
    revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(value + 100)}`),
    version: MarketingCanonicalVersion.make(1),
  },
});

const definition = (key: string): MarketingArtifactDefinition => {
  const found = getMarketingArtifactDefinition(key);
  if (found === undefined) throw new Error(`Missing test definition ${key}`);
  return found;
};

const typedValueForDefinition = (
  profileKey: string,
  field: MarketingArtifactFieldDefinition,
): MarketingArtifactTypedValue => {
  switch (field.value.kind) {
    case "text":
      return { kind: "text", value: `${field.label} fixture` };
    case "number":
      return { kind: "number", value: field.value.minimum ?? 1 };
    case "money":
      return { kind: "money", amount: 1, currency: "GBP" };
    case "percentage":
      return { kind: "percentage", value: 50, scale: "0-to-100" };
    case "enum":
      return {
        kind: "enum",
        enumerationKey: `${profileKey}/${field.key}`,
        value: field.value.values[0]!,
      };
    case "date":
      return { kind: "date", value: "2032-04-05" };
    case "duration":
      return { kind: "duration", value: 1, unit: field.value.units[0]! };
  }
};

const familyPayload = (
  artifact: MarketingArtifactDefinition,
  recordKey: string,
  evidenceClaimKey: string,
  nextActionKey: string,
): MarketingArtifactFamilyPayload => {
  switch (artifact.family) {
    case "document-brief":
      return {
        family: "document-brief",
        formatVersion: 1,
        executiveSummary: "Decision-ready brief.",
        sections: [
          {
            key: "primary-section",
            heading: "Primary",
            body: "Source-qualified content.",
            evidenceClaimKeys: [evidenceClaimKey],
            decisionKeys: ["primary-decision"],
          },
        ],
      };
    case "scorecard":
      return {
        family: "scorecard",
        formatVersion: 1,
        dimensions: [
          {
            key: "primary-dimension",
            label: "Primary",
            description: "Source-qualified score.",
            score: { value: 75, minimum: 0, maximum: 100 },
            band: "met",
            evidenceClaimKeys: [evidenceClaimKey],
            nextActionKeys: [nextActionKey],
          },
        ],
        calculationKeys: [],
        decisionRuleKeys: [],
      };
    case "dashboard":
      return {
        family: "dashboard",
        formatVersion: 1,
        metrics: [
          {
            key: "primary-metric",
            label: "Primary",
            definition: "Current source-qualified measure.",
            value: { kind: "number", value: 1 },
            periodStart: "2032-01-01",
            periodEnd: "2032-03-31",
            evidenceClaimKeys: [evidenceClaimKey],
            decisionUse: "Use for the next decision.",
          },
        ],
        calculationKeys: [],
        insights: [],
      };
    case "table-matrix":
      return {
        family: "table-matrix",
        formatVersion: 1,
        rowKeys: [recordKey],
        scoreKeys: [],
        calculationKeys: [],
      };
    case "canvas":
      return {
        family: "canvas",
        formatVersion: 1,
        zones: [{ key: "primary-zone", label: "Primary", order: 0 }],
        nodes: [
          {
            key: "primary-node",
            zoneKey: "primary-zone",
            recordKey,
            label: "Primary",
            evidenceClaimKeys: [evidenceClaimKey],
          },
        ],
        dependencyKeys: [],
      };
    case "plan":
      return {
        family: "plan",
        formatVersion: 1,
        items: [
          {
            key: "primary-item",
            recordKey,
            label: "Primary",
            state: "not-started",
            dependencyKeys: [],
            decisionRuleKeys: [],
          },
        ],
        milestones: [],
        decisionGateKeys: [],
      };
    case "portfolio":
      return {
        family: "portfolio",
        formatVersion: 1,
        cards: [
          {
            key: "primary-card",
            recordKey,
            itemType: "primary",
            title: "Primary",
            summary: "Source-qualified card.",
            dependencyKeys: [],
            evidenceClaimKeys: [evidenceClaimKey],
            contentState: "ready",
          },
        ],
        comparisonMetricKeys: [],
      };
  }
};

const payloadFor = (
  artifact: MarketingArtifactDefinition,
  options: {
    readonly sources?: ReadonlyArray<ReturnType<typeof source>>;
    readonly rollup?: MarketingWorkflowArtifactPayload["stepArtifactRollup"];
  } = {},
): MarketingWorkflowArtifactPayload => {
  const sources =
    options.sources ?? (artifact.family === "dashboard" ? [source(1), source(2)] : [source(1)]);
  const evidenceClaimKey = "primary-evidence";
  const affectedFieldPath = `extension.records[0].fields.${artifact.fields[0]!.key}`;
  const hasCorroboration =
    artifact.sourceFloor.minimumCorroboratedEvidenceClaims > 0 && sources.length >= 2;
  const evidenceClaimKeys =
    sources.length === 0
      ? []
      : hasCorroboration
        ? [evidenceClaimKey, "corroborated-evidence"]
        : [evidenceClaimKey];
  const recordKey = "primary-record";
  const nextActionKey = "review-output";
  return {
    kind: "marketing-workflow-artifact",
    payloadVersion: 1,
    artifactDefinitionKey: artifact.key,
    registrySnapshot: createMarketingArtifactRegistrySnapshot(artifact),
    title: artifact.title,
    summary: "A source-qualified artifact.",
    decisions: [
      {
        key: "primary-decision",
        headline: "Proceed with the bounded recommendation.",
        recommendation: "Review and decide.",
        rationale: ["The evidence is explicit."],
        evidenceClaimKeys: [evidenceClaimKey],
        assumptionKeys: [],
        decisionRuleKeys: [],
        confidence: "high",
      },
    ],
    evidenceClaims:
      sources.length === 0
        ? []
        : [
            {
              key: evidenceClaimKey,
              claim: "The profile record has direct support.",
              sources: [sources[0]!],
              strength: "direct",
              relation: "support",
              confidence: "high",
              affectedFieldPaths: [affectedFieldPath],
              counterEvidenceClaimKeys: [],
            },
            ...(hasCorroboration
              ? [
                  {
                    key: "corroborated-evidence",
                    claim: "Independent source revisions corroborate the profile record.",
                    sources: [...sources],
                    strength: "corroborated" as const,
                    relation: "support" as const,
                    confidence: "high" as const,
                    affectedFieldPaths: [affectedFieldPath],
                    counterEvidenceClaimKeys: [],
                  },
                ]
              : []),
          ],
    assumptions: [],
    dependencies: [],
    calculations: [],
    decisionRules: [],
    risks: [],
    missingInputs: [],
    nextActions: [
      {
        key: nextActionKey,
        action: "Review the artifact.",
        owner: { key: "marketing-lead", label: "Marketing lead", kind: "role" },
        output: "Reviewed artifact",
        completionPoint: "Review recorded",
        successSignal: "Next decision explicit",
        dependencyKeys: [],
      },
    ],
    extension: {
      schemaKey: artifact.extension.key,
      schemaVersion: 1,
      records: [
        {
          key: recordKey,
          title: "Primary finding",
          fields: Object.fromEntries(
            artifact.fields.map((field) => [
              field.key,
              typedValueForDefinition(artifact.key, field),
            ]),
          ),
          evidenceClaimKeys,
          assumptionKeys: sources.length === 0 ? ["source-pending"] : [],
        },
      ],
    },
    familyPayload: familyPayload(artifact, recordKey, evidenceClaimKey, nextActionKey),
    ...(sources.length === 0
      ? {
          assumptions: [
            {
              key: "source-pending",
              statement: "The record remains provisional.",
              basis: "Required sources are pending.",
              confidence: "low" as const,
              affectedFieldPaths: [affectedFieldPath],
            },
          ],
        }
      : {}),
    ...(artifact.kind === "parent" ? { stepArtifactRollup: options.rollup! } : {}),
  };
};

const childrenForStage = (
  workflowKey: "marketing-strategy" | "gtm",
  stageKey: string,
  axes: {
    readonly contentReadiness: MarketingChildRollupInput["contentReadiness"];
    readonly freshness: MarketingChildRollupInput["freshness"];
    readonly review: MarketingChildRollupInput["review"];
  },
): MarketingChildRollupInput[] => {
  const stage = getMarketingWorkflowStageDefinition(workflowKey, stageKey);
  if (stage === undefined) throw new Error("Missing stage fixture.");
  return stage.stepDefinitionKeys.flatMap((stepDefinitionKey, index) => {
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
        ...axes,
      },
    ];
  });
};

describe("Marketing workflow artifacts", () => {
  it("validates all seven strict family payloads and registered typed values", () => {
    const byFamily = new Map<string, MarketingArtifactDefinition>();
    for (const candidate of listMarketingStepArtifactDefinitions()) {
      if (!byFamily.has(candidate.family)) byFamily.set(candidate.family, candidate);
    }
    for (const artifact of byFamily.values()) {
      const payload = payloadFor(artifact);
      assert.equal(validateMarketingWorkflowArtifactPayload(payload).valid, true, artifact.key);
      assert.equal(projectMarketingArtifactView(payload).valid, true, artifact.key);
    }
  });

  it("rejects flat scalars, unregistered enums, and impossible calendar dates", () => {
    const scorecard = definition("ms_2_analysis_2_2_brand_assessment_tool");
    const scorePayload = payloadFor(scorecard);
    const status = scorecard.fields.find(({ key }) => key === "status")!;
    const flat = {
      ...scorePayload,
      extension: {
        ...scorePayload.extension,
        records: [
          {
            ...scorePayload.extension.records[0]!,
            fields: { ...scorePayload.extension.records[0]!.fields, [status.key]: "met" },
          },
        ],
      },
    };
    assert.equal(validateMarketingWorkflowArtifactPayload(flat).valid, false);

    const invalidEnum = {
      ...scorePayload,
      extension: {
        ...scorePayload.extension,
        records: [
          {
            ...scorePayload.extension.records[0]!,
            fields: {
              ...scorePayload.extension.records[0]!.fields,
              [status.key]: {
                kind: "enum",
                enumerationKey: `${scorecard.key}/${status.key}`,
                value: "invented",
              },
            },
          },
        ],
      },
    };
    const enumResult = validateMarketingWorkflowArtifactPayload(invalidEnum);
    assert.equal(enumResult.valid, false);
    if (!enumResult.valid) {
      assert.ok(enumResult.issues.some(({ code }) => code === "typed-field-invalid"));
    }

    const dated = definition("4_4_product_feature_release_schedule");
    const datePayload = payloadFor(dated);
    const dateField = dated.fields.find(({ value }) => value.kind === "date")!;
    const invalidDate = {
      ...datePayload,
      extension: {
        ...datePayload.extension,
        records: [
          {
            ...datePayload.extension.records[0]!,
            fields: {
              ...datePayload.extension.records[0]!.fields,
              [dateField.key]: { kind: "date", value: "2032-02-31" },
            },
          },
        ],
      },
    };
    assert.equal(validateMarketingWorkflowArtifactPayload(invalidDate).valid, false);
  });

  it("enforces versioned money, bounded percentage, and duration values", () => {
    const cases = [
      {
        artifact: definition("ms_6_plan_budget_6_1_marketing_budget_template"),
        fieldKey: "planned_amount",
        valid: { kind: "money", amount: 125_000, currency: "GBP" },
        invalid: { kind: "money", amount: 125_000, currency: "NOT" },
      },
      {
        artifact: definition("ms_3_objectives_3_1_marketing_funnel_calculator"),
        fieldKey: "conversion_rate",
        valid: { kind: "percentage", value: 25, scale: "0-to-100" },
        invalid: { kind: "percentage", value: 125, scale: "0-to-100" },
      },
      {
        artifact: definition("6_3_product_launch_checklist"),
        fieldKey: "duration",
        valid: { kind: "duration", value: 2, unit: "weeks" },
        invalid: { kind: "duration", value: -1, unit: "weeks" },
      },
    ] as const;
    for (const testCase of cases) {
      const payload = payloadFor(testCase.artifact);
      const withValue = (value: unknown) => ({
        ...payload,
        extension: {
          ...payload.extension,
          records: [
            {
              ...payload.extension.records[0]!,
              fields: {
                ...payload.extension.records[0]!.fields,
                [testCase.fieldKey]: value,
              },
            },
          ],
        },
      });
      assert.equal(validateMarketingWorkflowArtifactPayload(withValue(testCase.valid)).valid, true);
      assert.equal(
        validateMarketingWorkflowArtifactPayload(withValue(testCase.invalid)).valid,
        false,
      );
    }
  });

  it("rejects duplicate evidence and assumption references", () => {
    const artifact = definition("ms_1_alignment_1_1_balanced_scorecard_strategy_map");
    const payload = payloadFor(artifact);
    const claim = payload.evidenceClaims[0]!;
    const duplicateSource = {
      ...payload,
      evidenceClaims: [{ ...claim, sources: [claim.sources[0]!, claim.sources[0]!] }],
    };
    const sourceResult = validateMarketingWorkflowArtifactPayload(duplicateSource);
    assert.equal(sourceResult.valid, false);
    if (!sourceResult.valid) {
      assert.ok(sourceResult.issues.some(({ code }) => code === "duplicate-reference"));
    }

    const duplicateClaimReference = {
      ...payload,
      extension: {
        ...payload.extension,
        records: [
          {
            ...payload.extension.records[0]!,
            evidenceClaimKeys: [claim.key, claim.key],
          },
        ],
      },
    };
    assert.equal(validateMarketingWorkflowArtifactPayload(duplicateClaimReference).valid, false);

    const assumed = payloadFor(artifact, { sources: [] });
    const duplicateAssumptionReference = {
      ...assumed,
      extension: {
        ...assumed.extension,
        records: [
          {
            ...assumed.extension.records[0]!,
            assumptionKeys: ["source-pending", "source-pending"],
          },
        ],
      },
    };
    assert.equal(
      validateMarketingWorkflowArtifactPayload(duplicateAssumptionReference).valid,
      false,
    );
  });

  it("requires qualified decisions and registered affected profile fields", () => {
    const artifact = definition("ms_1_alignment_1_1_balanced_scorecard_strategy_map");
    const payload = payloadFor(artifact);
    const unqualifiedDecision = {
      ...payload,
      decisions: payload.decisions.map((decision) => ({
        ...decision,
        evidenceClaimKeys: [],
        assumptionKeys: [],
      })),
    };
    const decisionResult = validateMarketingWorkflowArtifactPayload(unqualifiedDecision);
    assert.equal(decisionResult.valid, false);
    if (!decisionResult.valid) {
      assert.ok(decisionResult.issues.some(({ code }) => code === "decision-unqualified"));
    }

    const unknownFieldPath = {
      ...payload,
      evidenceClaims: payload.evidenceClaims.map((claim) => ({
        ...claim,
        affectedFieldPaths: ["extension.records[0].fields.not_registered"],
      })),
    };
    const pathResult = validateMarketingWorkflowArtifactPayload(unknownFieldPath);
    assert.equal(pathResult.valid, false);
    if (!pathResult.valid) {
      assert.ok(pathResult.issues.some(({ code }) => code === "affected-field-path-invalid"));
    }
  });

  it("authenticates registry history and rejects fabricated family, parent, fields, and versions", () => {
    const artifact = definition("ms_1_alignment_1_1_balanced_scorecard_strategy_map");
    const snapshot = createMarketingArtifactRegistrySnapshot(artifact);
    assert.equal(Object.isFrozen(snapshot), true);
    assert.throws(() => createMarketingArtifactRegistrySnapshot({ ...artifact, family: "plan" }));
    assert.equal(
      validateMarketingArtifactRegistrySnapshot(snapshot, {
        mode: "historical-read",
        activeCatalogVersion: 2,
      }).valid,
      true,
    );
    const body = snapshot.body as Record<string, unknown>;
    for (const fabricatedBody of [
      { ...body, family: { ...(body.family as object), family: "plan" } },
      { ...body, renderer: { ...(body.renderer as object), family: "plan" } },
      {
        ...body,
        stage: { ...(body.stage as object), parentArtifactDefinitionKey: "wrong-parent" },
      },
      {
        ...body,
        artifactDefinition: {
          ...(body.artifactDefinition as object),
          fields: [
            ...((body.artifactDefinition as { fields: readonly unknown[] }).fields ?? []),
            (body.artifactDefinition as { fields: readonly unknown[] }).fields[0],
          ],
        },
      },
    ]) {
      assert.equal(
        validateMarketingArtifactRegistrySnapshot(
          { ...snapshot, body: fabricatedBody, bodySha256: bodySha256(fabricatedBody) },
          {
            mode: "historical-read",
            activeCatalogVersion: 2,
          },
        ).valid,
        false,
      );
    }
    assert.equal(
      validateMarketingArtifactRegistrySnapshot(
        {
          ...snapshot,
          catalogVersion: 2,
          artifactDefinitionVersion: 2,
        },
        { mode: "historical-read", activeCatalogVersion: 2 },
      ).valid,
      false,
    );
  });

  it("keeps source coverage separate and blocks a one-source dashboard", () => {
    const dashboard = definition("ms_2_analysis_2_1_key_marketing_metrics_dashboard");
    const oneSource = payloadFor(dashboard, { sources: [source(1)] });
    assert.equal(validateMarketingWorkflowArtifactPayload(oneSource).valid, true);
    assert.equal(assessMarketingArtifactContentReadiness(oneSource).state, "needs-sources");
    const falseCorroboration = {
      ...oneSource,
      evidenceClaims: oneSource.evidenceClaims.map((claim) => ({
        ...claim,
        strength: "corroborated",
      })),
    };
    const falseCorroborationResult = validateMarketingWorkflowArtifactPayload(falseCorroboration);
    assert.equal(falseCorroborationResult.valid, false);
    if (!falseCorroborationResult.valid) {
      assert.ok(
        falseCorroborationResult.issues.some(({ code }) => code === "corroboration-invalid"),
      );
    }
    const complete = payloadFor(dashboard);
    assert.equal(assessMarketingArtifactContentReadiness(complete).state, "ready");
  });

  it("keeps content, freshness, and review axes separate in the versioned stage decision", () => {
    const workflowKey = "gtm" as const;
    const stageKey = "positioning_product_strategy";
    const incomplete = buildMarketingStageDecision(workflowKey, stageKey, []);
    assert.equal(incomplete.valid, true);
    if (!incomplete.valid) return;
    assert.equal(incomplete.decision.status, "incomplete");

    const readyChildren = childrenForStage(workflowKey, stageKey, {
      contentReadiness: "ready",
      freshness: "current",
      review: "accepted",
    });
    const ready = buildMarketingStageDecision(workflowKey, stageKey, readyChildren);
    assert.equal(ready.valid, true);
    if (!ready.valid) return;
    assert.equal(ready.decision.status, "decision-ready");
    assert.equal(ready.decision.complete, true);
    assert.deepStrictEqual(
      ready.decision.entries
        .filter(({ requirement }) => requirement === "optional")
        .map(({ contentReadiness, freshness, review }) => [contentReadiness, freshness, review]),
      [
        ["missing", "unknown", "unreviewed"],
        ["missing", "unknown", "unreviewed"],
      ],
    );

    for (const [axis, expected] of [
      [{ contentReadiness: "partial", freshness: "current", review: "accepted" }, "partial"],
      [
        { contentReadiness: "ready", freshness: "unknown", review: "accepted" },
        "freshness-pending",
      ],
      [{ contentReadiness: "ready", freshness: "stale", review: "accepted" }, "stale"],
      [
        { contentReadiness: "ready", freshness: "current", review: "unreviewed" },
        "ready-for-review",
      ],
    ] as const) {
      const result = buildMarketingStageDecision(
        workflowKey,
        stageKey,
        childrenForStage(workflowKey, stageKey, axis),
      );
      assert.equal(result.valid, true);
      if (result.valid) assert.equal(result.decision.status, expected);
    }
  });

  it("strictly rejects bogus and excess child rollup inputs before computation", () => {
    const bogus = buildMarketingStageDecision("gtm", "positioning_product_strategy", [
      {
        stepDefinitionKey: "go_to_market_stage_2_2_1_positioning_statement_worksheet",
        artifact: {
          artifactId: "not-an-artifact-id",
          revision: { revisionId: "not-a-revision-id", version: 0 },
        },
        contentReadiness: "invented",
        freshness: "fresh-ish",
        review: "self-approved",
        excess: true,
      },
    ]);
    assert.equal(bogus.valid, false);
  });

  it("rejects a present rollup target that claims missing content", () => {
    const parent = definition("gtm_positioning_product_strategy_canvas");
    const children = childrenForStage("gtm", "positioning_product_strategy", {
      contentReadiness: "ready",
      freshness: "current",
      review: "accepted",
    });
    const rollup = buildMarketingStageDecision("gtm", "positioning_product_strategy", children);
    assert.equal(rollup.valid, true);
    if (!rollup.valid) return;
    const payload = payloadFor(parent, { rollup: rollup.decision });
    const forged = {
      ...payload,
      stepArtifactRollup: {
        ...rollup.decision,
        entries: rollup.decision.entries.map((entry, index) =>
          index === 0 ? { ...entry, contentReadiness: "missing" } : entry,
        ),
      },
    };
    assert.equal(validateMarketingWorkflowArtifactPayload(forged).valid, false);
  });

  it("requires an exact recomputed stage decision on parent artifacts", () => {
    const stage = getMarketingWorkflowStageDefinition("marketing-strategy", "alignment")!;
    const children = childrenForStage("marketing-strategy", "alignment", {
      contentReadiness: "ready",
      freshness: "current",
      review: "accepted",
    });
    const rollup = buildMarketingStageDecision("marketing-strategy", "alignment", children);
    assert.equal(rollup.valid, true);
    if (!rollup.valid) return;
    const parent = definition(stage.parentArtifactDefinitionKey);
    const payload = payloadFor(parent, { rollup: rollup.decision });
    assert.equal(validateMarketingWorkflowArtifactPayload(payload).valid, true);
    const forged = {
      ...payload,
      stepArtifactRollup: { ...rollup.decision, status: "decision-ready", complete: false },
    };
    const result = validateMarketingWorkflowArtifactPayload(forged);
    assert.equal(result.valid, false);
    if (!result.valid) assert.ok(result.issues.some(({ code }) => code === "rollup-mismatch"));
  });

  it("reproduces a v1 parent from saved membership, rule, and renderer after active v2 changes", async () => {
    const stage = getMarketingWorkflowStageDefinition("marketing-strategy", "alignment")!;
    const children = childrenForStage("marketing-strategy", "alignment", {
      contentReadiness: "ready",
      freshness: "current",
      review: "accepted",
    });
    const rollup = buildMarketingStageDecision("marketing-strategy", "alignment", children);
    assert.equal(rollup.valid, true);
    if (!rollup.valid) return;
    const parent = definition(stage.parentArtifactDefinitionKey);
    const payload = payloadFor(parent, { rollup: rollup.decision });
    const saved = validateMarketingArtifactRegistrySnapshot(payload.registrySnapshot, {
      mode: "historical-read",
      activeCatalogVersion: 2,
    });
    assert.equal(saved.valid, true);
    if (!saved.valid || saved.body.artifactDefinition.kind !== "parent") return;

    const savedParent = saved.body.artifactDefinition;
    const futureActiveV2 = {
      catalogVersion: 2,
      parent: {
        ...savedParent,
        version: 2,
        expectedStepDefinitionKeys: [
          ...savedParent.expectedStepDefinitionKeys.slice(1),
          savedParent.expectedStepDefinitionKeys[0]!,
        ],
        requiredStepDefinitionKeys: savedParent.requiredStepDefinitionKeys.slice(1),
        optionalStepDefinitionKeys: [
          ...savedParent.optionalStepDefinitionKeys,
          savedParent.requiredStepDefinitionKeys[0]!,
        ],
      },
      rule: {
        ...saved.body.stageDecisionRule,
        version: 2,
        review: "accepted-or-explicitly-waived",
      },
      renderer: {
        ...saved.body.renderer,
        version: 2,
        renderer: { ...saved.body.renderer.renderer, version: 2 },
        outputFormat: "marketing-artifact-view-v2",
      },
    } as const;
    assert.notEqual(
      JSON.stringify(futureActiveV2.parent.expectedStepDefinitionKeys),
      JSON.stringify(savedParent.expectedStepDefinitionKeys),
    );
    assert.notEqual(futureActiveV2.rule.review, saved.body.stageDecisionRule.review);
    assert.notEqual(futureActiveV2.renderer.outputFormat, saved.body.renderer.outputFormat);

    vi.resetModules();
    vi.doMock("./workflowCatalog.ts", async (importOriginal) => {
      const original = await importOriginal<typeof import("./workflowCatalog.ts")>();
      const activeSteps = new Map(
        futureActiveV2.parent.expectedStepDefinitionKeys.map((key, index) => {
          const current = original.getMarketingArtifactDefinition(key, 1);
          if (current?.kind !== "step") throw new Error(`Missing v1 step fixture ${key}.`);
          return [
            key,
            {
              ...current,
              version: 2,
              order: index,
              requirement: futureActiveV2.parent.requiredStepDefinitionKeys.includes(key)
                ? ("required" as const)
                : ("optional" as const),
            },
          ] as const;
        }),
      );
      const activeStage = {
        ...saved.body.stage,
        version: 2,
        stepDefinitionKeys: futureActiveV2.parent.expectedStepDefinitionKeys,
      };
      return {
        ...original,
        getMarketingArtifactDefinition: (key: string, version = 2) => {
          if (version !== 2) return original.getMarketingArtifactDefinition(key, version);
          if (key === futureActiveV2.parent.key) return structuredClone(futureActiveV2.parent);
          return structuredClone(activeSteps.get(key));
        },
        getMarketingWorkflowStageDefinition: (workflowKey: string, stageKey: string, version = 2) =>
          version === 2 && workflowKey === activeStage.workflowKey && stageKey === activeStage.key
            ? structuredClone(activeStage)
            : original.getMarketingWorkflowStageDefinition(
                workflowKey as "marketing-strategy" | "gtm",
                stageKey,
                version,
              ),
        getMarketingStageDecisionRuleRegistration: (version = 2) =>
          version === 2
            ? structuredClone(futureActiveV2.rule)
            : original.getMarketingStageDecisionRuleRegistration(version),
        getMarketingArtifactRendererRegistration: (key: string, version = 2) =>
          version === 2 && key === futureActiveV2.renderer.renderer.key
            ? structuredClone(futureActiveV2.renderer)
            : original.getMarketingArtifactRendererRegistration(key, version),
      };
    });

    try {
      const activeCatalog = await import("./workflowCatalog.ts");
      const activeArtifacts = await import("./workflowArtifact.ts");
      assert.deepStrictEqual(
        activeCatalog.getMarketingWorkflowStageDefinition("marketing-strategy", "alignment")
          ?.stepDefinitionKeys,
        futureActiveV2.parent.expectedStepDefinitionKeys,
      );
      assert.equal(
        activeCatalog.getMarketingStageDecisionRuleRegistration()?.version,
        futureActiveV2.rule.version,
      );
      assert.equal(
        activeCatalog.getMarketingArtifactRendererRegistration(futureActiveV2.renderer.renderer.key)
          ?.outputFormat,
        futureActiveV2.renderer.outputFormat,
      );
      assert.equal(
        activeArtifacts.buildMarketingStageDecision("marketing-strategy", "alignment", children)
          .valid,
        false,
      );

      const historical = activeArtifacts.validateMarketingWorkflowArtifactPayload(payload, {
        mode: "historical-read",
        activeCatalogVersion: futureActiveV2.catalogVersion,
      });
      assert.equal(historical.valid, true);
      if (!historical.valid) return;
      assert.deepStrictEqual(
        historical.payload.stepArtifactRollup?.entries.map(
          ({ stepDefinitionKey }) => stepDefinitionKey,
        ),
        savedParent.expectedStepDefinitionKeys,
      );
      assert.equal(historical.payload.stepArtifactRollup?.rule.version, 1);
      const projected = activeArtifacts.projectMarketingArtifactView(payload, {
        activeCatalogVersion: futureActiveV2.catalogVersion,
      });
      assert.equal(projected.valid, true);
      if (projected.valid) {
        assert.equal(projected.view.renderer.version, 1);
        assert.equal(projected.view.stageDecision?.rule.version, 1);
      }
    } finally {
      vi.doUnmock("./workflowCatalog.ts");
      vi.resetModules();
    }
  });

  it("reproduces only the exact registered historical projection", () => {
    const artifact = definition("ms_2_analysis_2_1_key_marketing_metrics_dashboard");
    const payload = payloadFor(artifact);
    const projection = createMarketingArtifactProjectionPayload(payload, {
      activeCatalogVersion: 2,
    });
    assert.equal(projection.valid, true);
    if (!projection.valid) return;
    assert.equal(
      validateMarketingArtifactProjectionPayload(projection.payload, payload, {
        activeCatalogVersion: 2,
      }).valid,
      true,
    );
    const changed = {
      ...projection.payload,
      sourceRegistryBodySha256: "0".repeat(64),
    };
    assert.equal(
      validateMarketingArtifactProjectionPayload(changed, payload, {
        activeCatalogVersion: 2,
      }).valid,
      false,
    );
  });
});
