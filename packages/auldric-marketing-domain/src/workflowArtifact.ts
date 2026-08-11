import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  type MarketingCanonicalDefinitionReference,
  MarketingCanonicalDefinitionReference as MarketingCanonicalDefinitionReferenceSchema,
  type MarketingCanonicalJson,
  type MarketingCanonicalRevisionReference,
  MarketingCanonicalRevisionReference as MarketingCanonicalRevisionReferenceSchema,
  type MarketingCanonicalSchemaReference,
  MarketingCanonicalSchemaReference as MarketingCanonicalSchemaReferenceSchema,
  type MarketingRegisteredRendererReference,
  MarketingRegisteredRendererReference as MarketingRegisteredRendererReferenceSchema,
  type MarketingSourceLineageReference,
  MarketingSourceLineageReference as MarketingSourceLineageReferenceSchema,
} from "./canonical.ts";
import { MarketingArtifactId, MarketingCanonicalRevisionId } from "./identity.ts";
import {
  getMarketingArtifactDefinition,
  getMarketingWorkflowDefinition,
  getMarketingWorkflowStageDefinition,
  MARKETING_WORKFLOW_CATALOG_KEY,
  MARKETING_WORKFLOW_CATALOG_VERSION,
  type MarketingArtifactDefinition,
  type MarketingArtifactFieldDefinition,
  type MarketingArtifactFieldValueType as CatalogMarketingArtifactFieldValueType,
  type MarketingArtifactSourceFloor,
  type MarketingParentArtifactDefinition,
  type MarketingSourceCapability as CatalogMarketingSourceCapability,
  type MarketingStepArtifactDefinition,
  type MarketingStepRequirement,
  type MarketingWorkflowKey as CatalogMarketingWorkflowKey,
  type MarketingWorkflowStageDefinition,
  marketingArtifactFamilies,
  marketingWorkflowCatalog,
} from "./workflowCatalog.ts";

const TrimmedText = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isNonEmpty(),
  Schema.isMaxLength(20_000),
);
const CatalogKey = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isNonEmpty(),
  Schema.isMaxLength(200),
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9._/-]{0,198}[a-z0-9])?$/u),
);
const FiniteNumber = Schema.Number.check(Schema.isFinite());
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

export const MarketingWorkflowKey = Schema.Literals(["marketing-strategy", "gtm"]);
export type MarketingWorkflowKey = CatalogMarketingWorkflowKey;
export const MarketingArtifactFamily = Schema.Literals(marketingArtifactFamilies);
export const MarketingArtifactFieldValueType = Schema.Literals([
  "text",
  "number",
  "money",
  "percentage",
  "enum",
  "date",
  "duration",
]);
export type MarketingArtifactFieldValueType = CatalogMarketingArtifactFieldValueType;
export const MarketingSourceCapability = Schema.Literals([
  "workspace-document",
  "transcript",
  "analytics",
  "manual-answer",
  "public-research",
]);
export type MarketingSourceCapability = CatalogMarketingSourceCapability;
export const MarketingSourceFreshness = Schema.Literals(["current", "stale", "unknown"]);
export type MarketingSourceFreshness = typeof MarketingSourceFreshness.Type;

const ArtifactFieldDefinition = Schema.Struct({
  key: CatalogKey,
  label: TrimmedText,
  valueType: MarketingArtifactFieldValueType,
  required: Schema.Literal(true),
});

const ArtifactSourceFloor = Schema.Struct({
  minimumAcceptedSources: NonNegativeInt,
  minimumCurrentSources: NonNegativeInt,
  acceptedCapabilities: Schema.Array(MarketingSourceCapability),
  sourceContentUse: Schema.Literal("evidence-only"),
});

const StepArtifactDefinitionSnapshot = Schema.Struct({
  kind: Schema.Literal("step"),
  key: CatalogKey,
  version: Schema.Literal(MARKETING_WORKFLOW_CATALOG_VERSION),
  definition: MarketingCanonicalDefinitionReferenceSchema,
  workflowKey: MarketingWorkflowKey,
  stageKey: CatalogKey,
  parentArtifactDefinitionKey: CatalogKey,
  title: TrimmedText,
  family: MarketingArtifactFamily,
  schema: MarketingCanonicalSchemaReferenceSchema,
  renderer: MarketingRegisteredRendererReferenceSchema,
  requirement: Schema.Literals(["required", "optional"]),
  order: NonNegativeInt,
  fields: Schema.Array(ArtifactFieldDefinition).check(Schema.isMinLength(1)),
  sourceFloor: ArtifactSourceFloor,
});

const ParentArtifactDefinitionSnapshot = Schema.Struct({
  kind: Schema.Literal("parent"),
  key: CatalogKey,
  version: Schema.Literal(MARKETING_WORKFLOW_CATALOG_VERSION),
  definition: MarketingCanonicalDefinitionReferenceSchema,
  workflowKey: MarketingWorkflowKey,
  stageKey: CatalogKey,
  title: TrimmedText,
  family: MarketingArtifactFamily,
  schema: MarketingCanonicalSchemaReferenceSchema,
  renderer: MarketingRegisteredRendererReferenceSchema,
  fields: Schema.Array(ArtifactFieldDefinition).check(Schema.isMinLength(1)),
  sourceFloor: ArtifactSourceFloor,
  expectedStepDefinitionKeys: Schema.Array(CatalogKey).check(Schema.isMinLength(1)),
  requiredStepDefinitionKeys: Schema.Array(CatalogKey).check(Schema.isMinLength(1)),
  optionalStepDefinitionKeys: Schema.Array(CatalogKey),
});

export const MarketingArtifactDefinitionSnapshot = Schema.Union([
  StepArtifactDefinitionSnapshot,
  ParentArtifactDefinitionSnapshot,
]);
export type MarketingArtifactDefinitionSnapshot = typeof MarketingArtifactDefinitionSnapshot.Type;

const WorkflowDefinitionSnapshot = Schema.Struct({
  key: MarketingWorkflowKey,
  version: Schema.Literal(MARKETING_WORKFLOW_CATALOG_VERSION),
  definition: MarketingCanonicalDefinitionReferenceSchema,
  title: TrimmedText,
});

const StageDefinitionSnapshot = Schema.Struct({
  key: CatalogKey,
  workflowKey: MarketingWorkflowKey,
  version: Schema.Literal(MARKETING_WORKFLOW_CATALOG_VERSION),
  definition: MarketingCanonicalDefinitionReferenceSchema,
  title: TrimmedText,
  order: NonNegativeInt,
  parentArtifactDefinitionKey: CatalogKey,
  sourceFloor: Schema.Struct({
    policy: Schema.Literal("each-required-child-meets-its-source-floor"),
    auditedSourceAssetCount: PositiveInt,
  }),
  stepDefinitionKeys: Schema.Array(CatalogKey).check(Schema.isMinLength(1)),
});

export const MarketingArtifactRegistrySnapshot = Schema.Struct({
  catalogKey: Schema.Literal(MARKETING_WORKFLOW_CATALOG_KEY),
  catalogVersion: Schema.Literal(MARKETING_WORKFLOW_CATALOG_VERSION),
  rollupRuleVersion: Schema.Literal(1),
  workflow: WorkflowDefinitionSnapshot,
  stage: StageDefinitionSnapshot,
  artifactDefinition: MarketingArtifactDefinitionSnapshot,
});
export type MarketingArtifactRegistrySnapshot = typeof MarketingArtifactRegistrySnapshot.Type;

export const MarketingArtifactSourceCoverageItem = Schema.Struct({
  source: MarketingSourceLineageReferenceSchema,
  capability: MarketingSourceCapability,
  freshness: MarketingSourceFreshness,
});
export type MarketingArtifactSourceCoverageItem = typeof MarketingArtifactSourceCoverageItem.Type;

export const MarketingArtifactSourceCoverage = Schema.Struct({
  sources: Schema.Array(MarketingArtifactSourceCoverageItem).check(Schema.isMaxLength(200)),
  missingRequirements: Schema.Array(TrimmedText).check(Schema.isMaxLength(50)),
});
export type MarketingArtifactSourceCoverage = typeof MarketingArtifactSourceCoverage.Type;

export const MarketingArtifactAssumption = Schema.Struct({
  key: CatalogKey,
  statement: TrimmedText,
  validationActionKey: Schema.optionalKey(CatalogKey),
});
export type MarketingArtifactAssumption = typeof MarketingArtifactAssumption.Type;

export const MarketingArtifactRisk = Schema.Struct({
  key: CatalogKey,
  statement: TrimmedText,
  severity: Schema.Literals(["low", "medium", "high", "critical"]),
  mitigation: Schema.optionalKey(TrimmedText),
});
export type MarketingArtifactRisk = typeof MarketingArtifactRisk.Type;

export const MarketingArtifactMissingInput = Schema.Struct({
  key: CatalogKey,
  description: TrimmedText,
  blocking: Schema.Boolean,
});
export type MarketingArtifactMissingInput = typeof MarketingArtifactMissingInput.Type;

export const MarketingArtifactNextAction = Schema.Struct({
  key: CatalogKey,
  action: TrimmedText,
  owner: TrimmedText,
  completionPoint: TrimmedText,
  successSignal: TrimmedText,
});
export type MarketingArtifactNextAction = typeof MarketingArtifactNextAction.Type;

export const MarketingArtifactFieldValue = Schema.Union([TrimmedText, FiniteNumber]);
export type MarketingArtifactFieldValue = typeof MarketingArtifactFieldValue.Type;

export const MarketingWorkflowArtifactMember = Schema.Struct({
  key: CatalogKey,
  title: TrimmedText,
  fields: Schema.Record(CatalogKey, MarketingArtifactFieldValue),
  evidenceRevisionIds: Schema.Array(MarketingCanonicalRevisionId).check(Schema.isMaxLength(200)),
  assumptionKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(50)),
});
export type MarketingWorkflowArtifactMember = typeof MarketingWorkflowArtifactMember.Type;

export const MarketingChildArtifactReadiness = Schema.Literals([
  "invalid",
  "needs-sources",
  "stale",
  "blocked",
  "partial",
  "ready-for-review",
]);
export type MarketingChildArtifactReadiness = typeof MarketingChildArtifactReadiness.Type;

const StepArtifactRollupTarget = Schema.Struct({
  artifactId: MarketingArtifactId,
  revision: MarketingCanonicalRevisionReferenceSchema,
});

export const MarketingStepArtifactRollupEntry = Schema.Struct({
  stepDefinitionKey: CatalogKey,
  requirement: Schema.Literals(["required", "optional"]),
  artifact: Schema.optionalKey(StepArtifactRollupTarget),
  readiness: Schema.Literals([
    "missing",
    "invalid",
    "needs-sources",
    "stale",
    "blocked",
    "partial",
    "ready-for-review",
  ]),
  /** Issue #11 owns the review transition and is the only production source for this signal. */
  hasAcceptedReview: Schema.Boolean,
});
export type MarketingStepArtifactRollupEntry = typeof MarketingStepArtifactRollupEntry.Type;

export const MarketingWorkflowArtifactPayload = Schema.Struct({
  kind: Schema.Literal("marketing-workflow-artifact"),
  payloadVersion: Schema.Literal(1),
  artifactDefinitionKey: CatalogKey,
  registrySnapshot: MarketingArtifactRegistrySnapshot,
  title: TrimmedText,
  summary: TrimmedText,
  sourceCoverage: MarketingArtifactSourceCoverage,
  assumptions: Schema.Array(MarketingArtifactAssumption).check(Schema.isMaxLength(100)),
  risks: Schema.Array(MarketingArtifactRisk).check(Schema.isMaxLength(100)),
  missingInputs: Schema.Array(MarketingArtifactMissingInput).check(Schema.isMaxLength(100)),
  nextActions: Schema.Array(MarketingArtifactNextAction).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(100),
  ),
  members: Schema.Array(MarketingWorkflowArtifactMember).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(500),
  ),
  stepArtifactRollup: Schema.optionalKey(
    Schema.Array(MarketingStepArtifactRollupEntry).check(Schema.isMaxLength(100)),
  ),
});
export type MarketingWorkflowArtifactPayload = typeof MarketingWorkflowArtifactPayload.Type;

export type MarketingArtifactValidationIssueCode =
  | "invalid-payload-envelope"
  | "artifact-definition-unregistered"
  | "artifact-definition-mismatch"
  | "registry-snapshot-mismatch"
  | "duplicate-source-reference"
  | "source-lineage-mismatch"
  | "source-capability-not-accepted"
  | "duplicate-envelope-key"
  | "duplicate-member-key"
  | "member-fields-mismatch"
  | "member-field-value-invalid"
  | "member-evidence-reference-missing"
  | "member-assumption-reference-missing"
  | "member-claim-unqualified"
  | "child-rollup-forbidden"
  | "parent-rollup-required"
  | "rollup-membership-mismatch"
  | "rollup-requirement-mismatch"
  | "rollup-state-mismatch"
  | "duplicate-rollup-artifact";

export interface MarketingArtifactValidationIssue {
  readonly code: MarketingArtifactValidationIssueCode;
  readonly path: string;
  readonly message: string;
}

export type MarketingArtifactValidationResult =
  | {
      readonly valid: true;
      readonly payload: MarketingWorkflowArtifactPayload;
      readonly definition: MarketingArtifactDefinitionSnapshot;
    }
  | {
      readonly valid: false;
      readonly issues: ReadonlyArray<MarketingArtifactValidationIssue>;
    };

const decodePayload = Schema.decodeUnknownOption(MarketingWorkflowArtifactPayload, {
  onExcessProperty: "error",
});

const snapshotArtifactDefinition = (
  definition: MarketingArtifactDefinition,
): MarketingArtifactDefinitionSnapshot => {
  if (definition.kind === "step") {
    return {
      kind: definition.kind,
      key: definition.key,
      version: definition.version,
      definition: definition.definition,
      workflowKey: definition.workflowKey,
      stageKey: definition.stageKey,
      parentArtifactDefinitionKey: definition.parentArtifactDefinitionKey,
      title: definition.title,
      family: definition.family,
      schema: definition.schema,
      renderer: definition.renderer,
      requirement: definition.requirement,
      order: definition.order,
      fields: definition.fields,
      sourceFloor: definition.sourceFloor,
    };
  }
  return {
    kind: definition.kind,
    key: definition.key,
    version: definition.version,
    definition: definition.definition,
    workflowKey: definition.workflowKey,
    stageKey: definition.stageKey,
    title: definition.title,
    family: definition.family,
    schema: definition.schema,
    renderer: definition.renderer,
    fields: definition.fields,
    sourceFloor: definition.sourceFloor,
    expectedStepDefinitionKeys: definition.expectedStepDefinitionKeys,
    requiredStepDefinitionKeys: definition.requiredStepDefinitionKeys,
    optionalStepDefinitionKeys: definition.optionalStepDefinitionKeys,
  };
};

export const createMarketingArtifactRegistrySnapshot = (
  definition: MarketingArtifactDefinition,
): MarketingArtifactRegistrySnapshot => {
  const workflow = getMarketingWorkflowDefinition(definition.workflowKey);
  const stage = getMarketingWorkflowStageDefinition(definition.workflowKey, definition.stageKey);
  if (workflow === undefined || stage === undefined) {
    throw new Error(`Marketing artifact definition has no workflow stage: ${definition.key}`);
  }
  return {
    catalogKey: MARKETING_WORKFLOW_CATALOG_KEY,
    catalogVersion: MARKETING_WORKFLOW_CATALOG_VERSION,
    rollupRuleVersion: 1,
    workflow: {
      key: workflow.key,
      version: workflow.version,
      definition: workflow.definition,
      title: workflow.title,
    },
    stage: {
      key: stage.key,
      workflowKey: definition.workflowKey,
      version: stage.version,
      definition: stage.definition,
      title: stage.title,
      order: stage.order,
      parentArtifactDefinitionKey: stage.parentArtifactDefinitionKey,
      sourceFloor: stage.sourceFloor,
      stepDefinitionKeys: stage.stepDefinitionKeys,
    },
    artifactDefinition: snapshotArtifactDefinition(definition),
  };
};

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

const equivalentJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(canonicalJson(left)) === JSON.stringify(canonicalJson(right));

const snapshotIsInternallyConsistent = (snapshot: MarketingArtifactRegistrySnapshot): boolean => {
  const definition = snapshot.artifactDefinition;
  const expectedDefinitionKey = `marketing/artifact/${definition.kind}/${definition.key}`;
  const expectedSchemaKey = `marketing/artifact/${definition.family}`;
  const expectedRendererKey = `marketing/renderer/${definition.family}`;
  const expectedWorkflowDefinitionKey = `marketing/workflow/${definition.workflowKey}`;
  const expectedStageDefinitionKey = `marketing/stage/${definition.workflowKey}/${definition.stageKey}`;
  const versions = [
    snapshot.catalogVersion,
    snapshot.workflow.version,
    snapshot.workflow.definition.version,
    snapshot.stage.version,
    snapshot.stage.definition.version,
    definition.version,
    definition.definition.version,
    definition.schema.version,
    definition.renderer.version,
  ];
  if (
    versions.some((version) => version !== MARKETING_WORKFLOW_CATALOG_VERSION) ||
    definition.definition.key !== expectedDefinitionKey ||
    definition.schema.key !== expectedSchemaKey ||
    definition.renderer.key !== expectedRendererKey ||
    snapshot.workflow.definition.key !== expectedWorkflowDefinitionKey ||
    snapshot.stage.definition.key !== expectedStageDefinitionKey ||
    new Set(snapshot.stage.stepDefinitionKeys).size !== snapshot.stage.stepDefinitionKeys.length
  ) {
    return false;
  }
  if (definition.kind === "step") {
    return snapshot.stage.stepDefinitionKeys.includes(definition.key);
  }
  const expected = new Set(definition.expectedStepDefinitionKeys);
  const required = new Set(definition.requiredStepDefinitionKeys);
  const optional = new Set(definition.optionalStepDefinitionKeys);
  return (
    expected.size === definition.expectedStepDefinitionKeys.length &&
    required.size === definition.requiredStepDefinitionKeys.length &&
    optional.size === definition.optionalStepDefinitionKeys.length &&
    [...required].every((key) => expected.has(key) && !optional.has(key)) &&
    [...optional].every((key) => expected.has(key)) &&
    required.size + optional.size === expected.size
  );
};

const revisionKey = (reference: MarketingSourceLineageReference): string =>
  `${reference.sourceId}/${reference.revision.revisionId}@${reference.revision.version}`;

const uniqueKeys = (
  entries: ReadonlyArray<{ readonly key: string }>,
  path: string,
  issues: MarketingArtifactValidationIssue[],
): Set<string> => {
  const keys = new Set<string>();
  entries.forEach(({ key }, index) => {
    if (keys.has(key)) {
      issues.push({
        code: "duplicate-envelope-key",
        path: `${path}[${index}].key`,
        message: `The key ${key} is duplicated in ${path}.`,
      });
    }
    keys.add(key);
  });
  return keys;
};

const fieldValueMatches = (
  value: MarketingArtifactFieldValue,
  valueType: CatalogMarketingArtifactFieldValueType,
): boolean => {
  if (valueType === "number" || valueType === "money" || valueType === "percentage") {
    return typeof value === "number" && Number.isFinite(value);
  }
  if (typeof value !== "string" || value.trim().length === 0) return false;
  if (valueType === "date") return /^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/u.test(value);
  return true;
};

const validateMembers = (
  payload: MarketingWorkflowArtifactPayload,
  definition: MarketingArtifactDefinitionSnapshot,
  issues: MarketingArtifactValidationIssue[],
): void => {
  const memberKeys = new Set<string>();
  const assumptionKeys = uniqueKeys(payload.assumptions, "assumptions", issues);
  const sourceRevisionIds = new Set(
    payload.sourceCoverage.sources.map(({ source }) => source.revision.revisionId),
  );
  const expectedFields = new Map(definition.fields.map((field) => [field.key, field]));

  payload.members.forEach((member, memberIndex) => {
    if (memberKeys.has(member.key)) {
      issues.push({
        code: "duplicate-member-key",
        path: `members[${memberIndex}].key`,
        message: `The member key ${member.key} is duplicated.`,
      });
    }
    memberKeys.add(member.key);
    const actualFieldKeys = Object.keys(member.fields).toSorted(compareText);
    const expectedFieldKeys = [...expectedFields.keys()].toSorted(compareText);
    if (!equivalentJson(actualFieldKeys, expectedFieldKeys)) {
      issues.push({
        code: "member-fields-mismatch",
        path: `members[${memberIndex}].fields`,
        message: "The member fields do not exactly match the saved artifact definition snapshot.",
      });
    }
    for (const [key, field] of expectedFields) {
      const value = member.fields[key];
      if (value === undefined || !fieldValueMatches(value, field.valueType)) {
        issues.push({
          code: "member-field-value-invalid",
          path: `members[${memberIndex}].fields.${key}`,
          message: `The value does not satisfy the ${field.valueType} field contract.`,
        });
      }
    }
    member.evidenceRevisionIds.forEach((revisionId, index) => {
      if (!sourceRevisionIds.has(revisionId)) {
        issues.push({
          code: "member-evidence-reference-missing",
          path: `members[${memberIndex}].evidenceRevisionIds[${index}]`,
          message: "The member evidence revision is absent from source coverage.",
        });
      }
    });
    member.assumptionKeys.forEach((key, index) => {
      if (!assumptionKeys.has(key)) {
        issues.push({
          code: "member-assumption-reference-missing",
          path: `members[${memberIndex}].assumptionKeys[${index}]`,
          message: "The member assumption key is absent from the artifact envelope.",
        });
      }
    });
    if (member.evidenceRevisionIds.length === 0 && member.assumptionKeys.length === 0) {
      issues.push({
        code: "member-claim-unqualified",
        path: `members[${memberIndex}]`,
        message: "Every artifact member must cite evidence or an explicit assumption.",
      });
    }
  });
};

const validateSourceCoverage = (
  payload: MarketingWorkflowArtifactPayload,
  definition: MarketingArtifactDefinitionSnapshot,
  canonicalSourceLineage: ReadonlyArray<MarketingSourceLineageReference> | undefined,
  issues: MarketingArtifactValidationIssue[],
): void => {
  const sourceKeys = new Set<string>();
  payload.sourceCoverage.sources.forEach((coverage, index) => {
    const key = revisionKey(coverage.source);
    if (sourceKeys.has(key)) {
      issues.push({
        code: "duplicate-source-reference",
        path: `sourceCoverage.sources[${index}].source`,
        message: "A source revision may appear only once in artifact source coverage.",
      });
    }
    sourceKeys.add(key);
    if (!definition.sourceFloor.acceptedCapabilities.includes(coverage.capability)) {
      issues.push({
        code: "source-capability-not-accepted",
        path: `sourceCoverage.sources[${index}].capability`,
        message: "The source capability is outside this artifact definition's source floor.",
      });
    }
  });
  if (canonicalSourceLineage !== undefined) {
    const canonicalKeys = new Set(canonicalSourceLineage.map(revisionKey));
    if (
      !equivalentJson(
        [...sourceKeys].toSorted(compareText),
        [...canonicalKeys].toSorted(compareText),
      )
    ) {
      issues.push({
        code: "source-lineage-mismatch",
        path: "sourceCoverage.sources",
        message: "Artifact source coverage must exactly match canonical source lineage.",
      });
    }
  }
};

const validateRollup = (
  payload: MarketingWorkflowArtifactPayload,
  definition: MarketingArtifactDefinitionSnapshot,
  issues: MarketingArtifactValidationIssue[],
): void => {
  if (definition.kind === "step") {
    if (payload.stepArtifactRollup !== undefined) {
      issues.push({
        code: "child-rollup-forbidden",
        path: "stepArtifactRollup",
        message: "A child artifact cannot carry a parent step rollup.",
      });
    }
    return;
  }
  const rollup = payload.stepArtifactRollup;
  if (rollup === undefined) {
    issues.push({
      code: "parent-rollup-required",
      path: "stepArtifactRollup",
      message: "A parent artifact must carry the complete expected child membership.",
    });
    return;
  }
  const entriesByKey = new Map<string, MarketingStepArtifactRollupEntry>();
  const artifactTargets = new Set<string>();
  rollup.forEach((entry, index) => {
    if (entriesByKey.has(entry.stepDefinitionKey)) {
      issues.push({
        code: "rollup-membership-mismatch",
        path: `stepArtifactRollup[${index}].stepDefinitionKey`,
        message: "A child definition appears more than once in the parent rollup.",
      });
    }
    entriesByKey.set(entry.stepDefinitionKey, entry);
    if (entry.artifact !== undefined) {
      const target = `${entry.artifact.artifactId}/${entry.artifact.revision.revisionId}`;
      if (artifactTargets.has(target)) {
        issues.push({
          code: "duplicate-rollup-artifact",
          path: `stepArtifactRollup[${index}].artifact`,
          message: "One artifact revision cannot satisfy two child definitions.",
        });
      }
      artifactTargets.add(target);
    }
    if ((entry.readiness === "missing") !== (entry.artifact === undefined)) {
      issues.push({
        code: "rollup-state-mismatch",
        path: `stepArtifactRollup[${index}]`,
        message: "Missing rollup state and artifact presence must agree.",
      });
    }
    if (entry.artifact === undefined && entry.hasAcceptedReview) {
      issues.push({
        code: "rollup-state-mismatch",
        path: `stepArtifactRollup[${index}].hasAcceptedReview`,
        message: "A missing child cannot have an accepted review signal.",
      });
    }
  });
  const actualKeys = [...entriesByKey.keys()].toSorted(compareText);
  const expectedKeys = [...definition.expectedStepDefinitionKeys].toSorted(compareText);
  if (!equivalentJson(actualKeys, expectedKeys)) {
    issues.push({
      code: "rollup-membership-mismatch",
      path: "stepArtifactRollup",
      message: "The parent rollup must contain exactly every expected required and optional child.",
    });
  }
  for (const key of definition.expectedStepDefinitionKeys) {
    const entry = entriesByKey.get(key);
    if (entry === undefined) continue;
    const expectedRequirement: MarketingStepRequirement =
      definition.optionalStepDefinitionKeys.includes(key) ? "optional" : "required";
    if (entry.requirement !== expectedRequirement) {
      issues.push({
        code: "rollup-requirement-mismatch",
        path: `stepArtifactRollup.${key}.requirement`,
        message: "The rollup cannot change a child definition's required or optional state.",
      });
    }
  }
};

export interface ValidateMarketingWorkflowArtifactPayloadOptions {
  readonly mode?: "write-current" | "historical-read";
  readonly canonicalSourceLineage?: ReadonlyArray<MarketingSourceLineageReference>;
  readonly expectedSchema?: MarketingCanonicalSchemaReference;
  readonly expectedDefinition?: MarketingCanonicalDefinitionReference;
}

export const validateMarketingWorkflowArtifactPayload = (
  input: unknown,
  options: ValidateMarketingWorkflowArtifactPayloadOptions = {},
): MarketingArtifactValidationResult => {
  const decoded = decodePayload(input);
  if (Option.isNone(decoded)) {
    return {
      valid: false,
      issues: [
        {
          code: "invalid-payload-envelope",
          path: "$",
          message:
            "The artifact does not satisfy the strict versioned Marketing artifact envelope.",
        },
      ],
    };
  }
  const payload = decoded.value;
  const issues: MarketingArtifactValidationIssue[] = [];
  const savedDefinition = payload.registrySnapshot.artifactDefinition;
  if (!snapshotIsInternallyConsistent(payload.registrySnapshot)) {
    issues.push({
      code: "registry-snapshot-mismatch",
      path: "registrySnapshot",
      message: "The saved workflow/stage/artifact/schema/renderer snapshot is inconsistent.",
    });
  }
  if (payload.artifactDefinitionKey !== savedDefinition.key) {
    issues.push({
      code: "artifact-definition-mismatch",
      path: "artifactDefinitionKey",
      message: "The artifact key and saved registry definition do not agree.",
    });
  }
  if (
    options.expectedSchema !== undefined &&
    !equivalentJson(options.expectedSchema, savedDefinition.schema)
  ) {
    issues.push({
      code: "artifact-definition-mismatch",
      path: "registrySnapshot.artifactDefinition.schema",
      message: "The saved schema does not match the canonical write context.",
    });
  }
  if (
    options.expectedDefinition !== undefined &&
    !equivalentJson(options.expectedDefinition, savedDefinition.definition)
  ) {
    issues.push({
      code: "artifact-definition-mismatch",
      path: "registrySnapshot.artifactDefinition.definition",
      message: "The saved definition does not match the canonical write context.",
    });
  }
  if ((options.mode ?? "write-current") === "write-current") {
    const currentDefinition = getMarketingArtifactDefinition(payload.artifactDefinitionKey);
    if (currentDefinition === undefined) {
      issues.push({
        code: "artifact-definition-unregistered",
        path: "artifactDefinitionKey",
        message: "The artifact definition is not registered in the active catalog.",
      });
    } else if (
      !equivalentJson(
        payload.registrySnapshot,
        createMarketingArtifactRegistrySnapshot(currentDefinition),
      )
    ) {
      issues.push({
        code: "registry-snapshot-mismatch",
        path: "registrySnapshot",
        message: "New writes must save the exact active registry/schema/renderer/rule snapshot.",
      });
    }
  }
  if (
    payload.registrySnapshot.workflow.key !== savedDefinition.workflowKey ||
    payload.registrySnapshot.stage.workflowKey !== savedDefinition.workflowKey ||
    payload.registrySnapshot.stage.key !== savedDefinition.stageKey ||
    payload.registrySnapshot.stage.parentArtifactDefinitionKey !==
      (savedDefinition.kind === "parent"
        ? savedDefinition.key
        : savedDefinition.parentArtifactDefinitionKey) ||
    (savedDefinition.kind === "parent" &&
      !equivalentJson(
        payload.registrySnapshot.stage.stepDefinitionKeys,
        savedDefinition.expectedStepDefinitionKeys,
      )) ||
    (savedDefinition.kind === "step" &&
      !payload.registrySnapshot.stage.stepDefinitionKeys.includes(savedDefinition.key))
  ) {
    issues.push({
      code: "artifact-definition-mismatch",
      path: "registrySnapshot",
      message: "The workflow, stage, parent, and artifact snapshots do not form one hierarchy.",
    });
  }
  uniqueKeys(payload.risks, "risks", issues);
  uniqueKeys(payload.missingInputs, "missingInputs", issues);
  uniqueKeys(payload.nextActions, "nextActions", issues);
  validateSourceCoverage(payload, savedDefinition, options.canonicalSourceLineage, issues);
  validateMembers(payload, savedDefinition, issues);
  validateRollup(payload, savedDefinition, issues);
  if (issues.length > 0) {
    return {
      valid: false,
      issues: issues.toSorted(
        (left, right) =>
          compareText(left.path, right.path) ||
          compareText(left.code, right.code) ||
          compareText(left.message, right.message),
      ),
    };
  }
  return { valid: true, payload, definition: savedDefinition };
};

export const MarketingArtifactReadinessStatus = Schema.Literals([
  "invalid",
  "needs-sources",
  "stale",
  "blocked",
  "partial",
  "ready-for-review",
  "decision-ready",
]);
export type MarketingArtifactReadinessStatus = typeof MarketingArtifactReadinessStatus.Type;

export interface MarketingArtifactReadiness {
  readonly status: MarketingArtifactReadinessStatus;
  readonly reasons: ReadonlyArray<string>;
  readonly acceptedSourceCount: number;
  readonly currentSourceCount: number;
  readonly requiredChildCount: number;
  readonly presentRequiredChildCount: number;
  readonly acceptedReviewCount: number;
}

const readinessFromValidPayload = (
  payload: MarketingWorkflowArtifactPayload,
  definition: MarketingArtifactDefinitionSnapshot,
): MarketingArtifactReadiness => {
  const acceptedSourceCount = payload.sourceCoverage.sources.length;
  const currentSourceCount = payload.sourceCoverage.sources.filter(
    ({ freshness }) => freshness === "current",
  ).length;
  const base = {
    acceptedSourceCount,
    currentSourceCount,
    requiredChildCount: 0,
    presentRequiredChildCount: 0,
    acceptedReviewCount: 0,
  };
  if (acceptedSourceCount < definition.sourceFloor.minimumAcceptedSources) {
    return { ...base, status: "needs-sources", reasons: ["source floor is not met"] };
  }
  if (currentSourceCount < definition.sourceFloor.minimumCurrentSources) {
    return { ...base, status: "stale", reasons: ["current-source floor is not met"] };
  }
  if (
    acceptedSourceCount > 0 &&
    currentSourceCount === 0 &&
    payload.sourceCoverage.sources.some(({ freshness }) => freshness === "stale")
  ) {
    return { ...base, status: "stale", reasons: ["all covered sources are stale"] };
  }
  if (payload.missingInputs.some(({ blocking }) => blocking)) {
    return { ...base, status: "blocked", reasons: ["a required input is blocked"] };
  }
  if (definition.kind === "parent") {
    const rollup = payload.stepArtifactRollup ?? [];
    const required = rollup.filter(({ requirement }) => requirement === "required");
    const presentOptional = rollup.filter(
      ({ requirement, artifact }) => requirement === "optional" && artifact !== undefined,
    );
    const present = required.filter(({ artifact }) => artifact !== undefined);
    const reviewed = required.filter(({ hasAcceptedReview }) => hasAcceptedReview);
    const parentBase = {
      acceptedSourceCount,
      currentSourceCount,
      requiredChildCount: required.length,
      presentRequiredChildCount: present.length,
      acceptedReviewCount: reviewed.length,
    };
    if (present.length !== definition.requiredStepDefinitionKeys.length) {
      return {
        ...parentBase,
        status: "blocked",
        reasons: ["required child artifacts are missing"],
      };
    }
    const states = new Set(required.map(({ readiness }) => readiness));
    if (states.has("invalid") || states.has("blocked")) {
      return {
        ...parentBase,
        status: "blocked",
        reasons: ["a required child is blocked or invalid"],
      };
    }
    if (states.has("needs-sources")) {
      return {
        ...parentBase,
        status: "needs-sources",
        reasons: ["a required child needs sources"],
      };
    }
    if (states.has("stale")) {
      return { ...parentBase, status: "stale", reasons: ["a required child has stale sources"] };
    }
    if (
      states.has("partial") ||
      presentOptional.some(
        ({ readiness, hasAcceptedReview }) =>
          readiness !== "ready-for-review" || !hasAcceptedReview,
      ) ||
      payload.assumptions.length > 0 ||
      payload.sourceCoverage.sources.some(({ freshness }) => freshness === "unknown") ||
      payload.sourceCoverage.missingRequirements.length > 0 ||
      payload.missingInputs.length > 0
    ) {
      return { ...parentBase, status: "partial", reasons: ["the synthesis remains qualified"] };
    }
    if (reviewed.length !== required.length) {
      return {
        ...parentBase,
        status: "ready-for-review",
        reasons: ["accepted child reviews are incomplete"],
      };
    }
    return { ...parentBase, status: "decision-ready", reasons: [] };
  }
  if (
    payload.assumptions.length > 0 ||
    payload.sourceCoverage.sources.some(({ freshness }) => freshness === "unknown") ||
    payload.sourceCoverage.missingRequirements.length > 0 ||
    payload.missingInputs.length > 0
  ) {
    return { ...base, status: "partial", reasons: ["the artifact remains qualified"] };
  }
  return { ...base, status: "ready-for-review", reasons: [] };
};

export const assessMarketingArtifactReadiness = (
  input: unknown,
  options: ValidateMarketingWorkflowArtifactPayloadOptions = {},
): MarketingArtifactReadiness => {
  const validation = validateMarketingWorkflowArtifactPayload(input, options);
  if (!validation.valid) {
    return {
      status: "invalid",
      reasons: validation.issues.map(({ message }) => message),
      acceptedSourceCount: 0,
      currentSourceCount: 0,
      requiredChildCount: 0,
      presentRequiredChildCount: 0,
      acceptedReviewCount: 0,
    };
  }
  return readinessFromValidPayload(validation.payload, validation.definition);
};

export interface MarketingChildRollupInput {
  readonly stepDefinitionKey: string;
  readonly artifact?: {
    readonly artifactId: MarketingArtifactId;
    readonly revision: MarketingCanonicalRevisionReference;
  };
  readonly readiness: MarketingChildArtifactReadiness;
  /** Must be supplied from issue #11's verified review projection in production. */
  readonly hasAcceptedReview: boolean;
}

export type MarketingStageRollupStatus =
  | "incomplete"
  | "blocked"
  | "needs-sources"
  | "stale"
  | "partial"
  | "ready-for-review"
  | "decision-ready";

export interface MarketingStageRollup {
  readonly workflowKey: CatalogMarketingWorkflowKey;
  readonly stageKey: string;
  readonly parentArtifactDefinitionKey: string;
  readonly status: MarketingStageRollupStatus;
  readonly complete: boolean;
  readonly entries: ReadonlyArray<MarketingStepArtifactRollupEntry>;
}

export type BuildMarketingStageRollupResult =
  | { readonly valid: true; readonly rollup: MarketingStageRollup }
  | { readonly valid: false; readonly issues: ReadonlyArray<string> };

const rollupStatus = (
  entries: ReadonlyArray<MarketingStepArtifactRollupEntry>,
): MarketingStageRollupStatus => {
  const required = entries.filter(({ requirement }) => requirement === "required");
  const presentOptional = entries.filter(
    ({ requirement, artifact }) => requirement === "optional" && artifact !== undefined,
  );
  if (required.some(({ readiness }) => readiness === "missing")) return "incomplete";
  if (required.some(({ readiness }) => readiness === "invalid" || readiness === "blocked")) {
    return "blocked";
  }
  if (required.some(({ readiness }) => readiness === "needs-sources")) return "needs-sources";
  if (required.some(({ readiness }) => readiness === "stale")) return "stale";
  if (required.some(({ readiness }) => readiness === "partial")) return "partial";
  if (required.some(({ hasAcceptedReview }) => !hasAcceptedReview)) return "ready-for-review";
  if (
    presentOptional.some(
      ({ readiness, hasAcceptedReview }) => readiness !== "ready-for-review" || !hasAcceptedReview,
    )
  ) {
    return "partial";
  }
  return "decision-ready";
};

export const buildMarketingStageRollup = (
  workflow: CatalogMarketingWorkflowKey,
  stageKey: string,
  children: ReadonlyArray<MarketingChildRollupInput>,
): BuildMarketingStageRollupResult => {
  const stage = getMarketingWorkflowStageDefinition(workflow, stageKey);
  if (stage === undefined) {
    return { valid: false, issues: [`Unregistered Marketing stage: ${workflow}/${stageKey}`] };
  }
  const inputByKey = new Map<string, MarketingChildRollupInput>();
  const issues: string[] = [];
  for (const child of children) {
    if (inputByKey.has(child.stepDefinitionKey)) {
      issues.push(`Duplicate child rollup input: ${child.stepDefinitionKey}`);
    }
    if (!stage.stepDefinitionKeys.includes(child.stepDefinitionKey)) {
      issues.push(`Child does not belong to stage: ${child.stepDefinitionKey}`);
    }
    inputByKey.set(child.stepDefinitionKey, child);
  }
  if (issues.length > 0) return { valid: false, issues: issues.toSorted(compareText) };
  const entries = stage.stepDefinitionKeys.map((key): MarketingStepArtifactRollupEntry => {
    const definition = getMarketingArtifactDefinition(key);
    if (definition?.kind !== "step") {
      throw new Error(`Catalog integrity failure for child artifact: ${key}`);
    }
    const input = inputByKey.get(key);
    if (input?.artifact === undefined) {
      return {
        stepDefinitionKey: key,
        requirement: definition.requirement,
        readiness: "missing",
        hasAcceptedReview: false,
      };
    }
    return {
      stepDefinitionKey: key,
      requirement: definition.requirement,
      artifact: input.artifact,
      readiness: input.readiness,
      hasAcceptedReview: input.hasAcceptedReview,
    };
  });
  const status = rollupStatus(entries);
  return {
    valid: true,
    rollup: {
      workflowKey: workflow,
      stageKey,
      parentArtifactDefinitionKey: stage.parentArtifactDefinitionKey,
      status,
      complete: !entries.some(
        ({ requirement, readiness }) => requirement === "required" && readiness === "missing",
      ),
      entries,
    },
  };
};

export type MarketingArtifactProjectionKind =
  | "narrative-brief"
  | "score-grid"
  | "metric-dashboard"
  | "comparison-matrix"
  | "relationship-canvas"
  | "sequenced-plan"
  | "card-portfolio";

export interface MarketingRegisteredArtifactRenderer {
  readonly reference: MarketingRegisteredRendererReference;
  readonly family: MarketingArtifactDefinitionSnapshot["family"];
  readonly projectionKind: MarketingArtifactProjectionKind;
}

const rendererProjectionByFamily: Readonly<
  Record<MarketingArtifactDefinitionSnapshot["family"], MarketingArtifactProjectionKind>
> = {
  "document-brief": "narrative-brief",
  scorecard: "score-grid",
  dashboard: "metric-dashboard",
  "table-matrix": "comparison-matrix",
  canvas: "relationship-canvas",
  plan: "sequenced-plan",
  portfolio: "card-portfolio",
};

export const marketingRegisteredArtifactRenderers: ReadonlyArray<MarketingRegisteredArtifactRenderer> =
  marketingArtifactFamilies.map((family) => {
    const definition =
      marketingWorkflowCatalog.steps.find((candidate) => candidate.family === family) ??
      marketingWorkflowCatalog.parents.find((candidate) => candidate.family === family);
    if (definition === undefined) throw new Error(`Missing Marketing renderer family: ${family}`);
    return {
      reference: definition.renderer,
      family,
      projectionKind: rendererProjectionByFamily[family]!,
    };
  });

export interface MarketingArtifactViewMember {
  readonly key: string;
  readonly title: string;
  readonly cells: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly value: MarketingArtifactFieldValue;
  }>;
  readonly evidenceCount: number;
  readonly assumptionCount: number;
}

export interface MarketingArtifactView {
  readonly renderer: MarketingRegisteredRendererReference;
  readonly projectionKind: MarketingArtifactProjectionKind;
  readonly artifactDefinitionKey: string;
  readonly definitionVersion: number;
  readonly workflowKey: CatalogMarketingWorkflowKey;
  readonly stageKey: string;
  readonly family: MarketingArtifactDefinitionSnapshot["family"];
  readonly title: string;
  readonly summary: string;
  readonly readiness: MarketingArtifactReadiness;
  readonly members: ReadonlyArray<MarketingArtifactViewMember>;
  readonly rollup: ReadonlyArray<MarketingStepArtifactRollupEntry>;
}

const MarketingArtifactReadinessSchema = Schema.Struct({
  status: MarketingArtifactReadinessStatus,
  reasons: Schema.Array(TrimmedText),
  acceptedSourceCount: NonNegativeInt,
  currentSourceCount: NonNegativeInt,
  requiredChildCount: NonNegativeInt,
  presentRequiredChildCount: NonNegativeInt,
  acceptedReviewCount: NonNegativeInt,
});

const MarketingArtifactViewMemberSchema = Schema.Struct({
  key: CatalogKey,
  title: TrimmedText,
  cells: Schema.Array(
    Schema.Struct({
      key: CatalogKey,
      label: TrimmedText,
      value: MarketingArtifactFieldValue,
    }),
  ).check(Schema.isMinLength(1)),
  evidenceCount: NonNegativeInt,
  assumptionCount: NonNegativeInt,
});

export const MarketingArtifactView = Schema.Struct({
  renderer: MarketingRegisteredRendererReferenceSchema,
  projectionKind: Schema.Literals([
    "narrative-brief",
    "score-grid",
    "metric-dashboard",
    "comparison-matrix",
    "relationship-canvas",
    "sequenced-plan",
    "card-portfolio",
  ]),
  artifactDefinitionKey: CatalogKey,
  definitionVersion: PositiveInt,
  workflowKey: MarketingWorkflowKey,
  stageKey: CatalogKey,
  family: MarketingArtifactFamily,
  title: TrimmedText,
  summary: TrimmedText,
  readiness: MarketingArtifactReadinessSchema,
  members: Schema.Array(MarketingArtifactViewMemberSchema).check(Schema.isMinLength(1)),
  rollup: Schema.Array(MarketingStepArtifactRollupEntry),
});

export const MarketingArtifactProjectionPayload = Schema.Struct({
  kind: Schema.Literal("marketing-artifact-projection"),
  payloadVersion: Schema.Literal(1),
  registrySnapshot: MarketingArtifactRegistrySnapshot,
  view: MarketingArtifactView,
});
export type MarketingArtifactProjectionPayload = typeof MarketingArtifactProjectionPayload.Type;

export type ProjectMarketingArtifactViewResult =
  | { readonly valid: true; readonly view: MarketingArtifactView }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactValidationIssue> };

export const projectMarketingArtifactView = (
  input: unknown,
): ProjectMarketingArtifactViewResult => {
  const validation = validateMarketingWorkflowArtifactPayload(input, { mode: "historical-read" });
  if (!validation.valid) return validation;
  const { payload, definition } = validation;
  const renderer = marketingRegisteredArtifactRenderers.find(
    (candidate) =>
      candidate.family === definition.family &&
      candidate.reference.key === definition.renderer.key &&
      candidate.reference.version === definition.renderer.version,
  );
  if (renderer === undefined) {
    return {
      valid: false,
      issues: [
        {
          code: "artifact-definition-mismatch",
          path: "registrySnapshot.artifactDefinition.renderer",
          message: "The saved artifact renderer is not registered for its family and version.",
        },
      ],
    };
  }
  return {
    valid: true,
    view: {
      renderer: renderer.reference,
      projectionKind: renderer.projectionKind,
      artifactDefinitionKey: definition.key,
      definitionVersion: definition.version,
      workflowKey: definition.workflowKey,
      stageKey: definition.stageKey,
      family: definition.family,
      title: payload.title,
      summary: payload.summary,
      readiness: readinessFromValidPayload(payload, definition),
      members: payload.members.map((member) => ({
        key: member.key,
        title: member.title,
        cells: definition.fields.map((field) => ({
          key: field.key,
          label: field.label,
          value: member.fields[field.key]!,
        })),
        evidenceCount: member.evidenceRevisionIds.length,
        assumptionCount: member.assumptionKeys.length,
      })),
      rollup: payload.stepArtifactRollup ?? [],
    },
  };
};

export type CreateMarketingArtifactProjectionPayloadResult =
  | { readonly valid: true; readonly payload: MarketingArtifactProjectionPayload }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactValidationIssue> };

export const createMarketingArtifactProjectionPayload = (
  input: unknown,
): CreateMarketingArtifactProjectionPayloadResult => {
  const payload = decodePayload(input);
  if (Option.isNone(payload)) {
    return {
      valid: false,
      issues: [
        {
          code: "invalid-payload-envelope",
          path: "$",
          message: "The source artifact is not a versioned Marketing artifact payload.",
        },
      ],
    };
  }
  const projection = projectMarketingArtifactView(payload.value);
  if (!projection.valid) return projection;
  return {
    valid: true,
    payload: {
      kind: "marketing-artifact-projection",
      payloadVersion: 1,
      registrySnapshot: payload.value.registrySnapshot,
      view: projection.view,
    },
  };
};

const decodeProjectionPayload = Schema.decodeUnknownOption(MarketingArtifactProjectionPayload, {
  onExcessProperty: "error",
});

export const validateMarketingArtifactProjectionPayload = (
  input: unknown,
  sourceArtifactPayload: unknown,
): CreateMarketingArtifactProjectionPayloadResult => {
  const decoded = decodeProjectionPayload(input);
  if (Option.isNone(decoded)) {
    return {
      valid: false,
      issues: [
        {
          code: "invalid-payload-envelope",
          path: "$",
          message: "The saved view does not satisfy the strict Marketing projection envelope.",
        },
      ],
    };
  }
  const expected = createMarketingArtifactProjectionPayload(sourceArtifactPayload);
  if (!expected.valid) return expected;
  if (!equivalentJson(decoded.value, expected.payload)) {
    return {
      valid: false,
      issues: [
        {
          code: "artifact-definition-mismatch",
          path: "$",
          message: "The saved view is not the registered projection of its exact source revision.",
        },
      ],
    };
  }
  return { valid: true, payload: decoded.value };
};

export const marketingArtifactPayloadAsCanonicalJson = (
  payload: MarketingWorkflowArtifactPayload,
): MarketingCanonicalJson => payload as MarketingCanonicalJson;

export const marketingArtifactDefinitionReference = (
  definition: MarketingArtifactDefinition,
): MarketingCanonicalDefinitionReference => definition.definition;

export const marketingArtifactSchemaReference = (
  definition: MarketingArtifactDefinition,
): MarketingCanonicalSchemaReference => definition.schema;

export const marketingArtifactRendererReference = (
  definition: MarketingArtifactDefinition,
): MarketingRegisteredRendererReference => definition.renderer;

export type {
  MarketingArtifactDefinition,
  MarketingArtifactFieldDefinition,
  MarketingArtifactSourceFloor,
  MarketingParentArtifactDefinition,
  MarketingStepArtifactDefinition,
  MarketingWorkflowStageDefinition,
};
