// @effect-diagnostics nodeBuiltinImport:off - immutable registry snapshots use local SHA-256 membership digests.
import * as NodeCrypto from "node:crypto";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  type MarketingCanonicalDefinitionReference,
  type MarketingCanonicalJson,
  MarketingCanonicalRevisionReference as MarketingCanonicalRevisionReferenceSchema,
  type MarketingCanonicalSchemaReference,
  type MarketingRegisteredRendererReference,
  type MarketingSourceLineageReference,
  MarketingSourceLineageReference as MarketingSourceLineageReferenceSchema,
} from "./canonical.ts";
import { MarketingArtifactId } from "./identity.ts";
import {
  getMarketingArtifactDefinition,
  getMarketingArtifactFamilyRegistration,
  getMarketingArtifactRendererRegistration,
  getMarketingStageDecisionRuleRegistration,
  getMarketingWorkflowDefinition,
  getMarketingWorkflowStageDefinition,
  MARKETING_WORKFLOW_CATALOG_KEY,
  MARKETING_WORKFLOW_CATALOG_VERSION,
  MARKETING_WORKFLOW_GOLDEN_MANIFEST_SHA256,
  type MarketingArtifactDefinition,
  type MarketingArtifactFamilyRegistration,
  type MarketingArtifactRendererRegistration,
  type MarketingParentArtifactDefinition,
  type MarketingStageDecisionRuleRegistration,
  type MarketingStepArtifactDefinition,
  type MarketingStepRequirement,
  type MarketingWorkflowDefinition,
  type MarketingWorkflowKey,
  type MarketingWorkflowStageDefinition,
} from "./workflowCatalog.ts";
import {
  MarketingArtifactExtensionRecord,
  MarketingArtifactFamilyPayload,
  MarketingArtifactTypedValue,
  marketingArtifactFamilyPayloadMatches,
  type MarketingArtifactExtensionRecord as MarketingArtifactExtensionRecordType,
  type MarketingArtifactFamilyPayload as MarketingArtifactFamilyPayloadType,
  validateMarketingArtifactFieldValue,
} from "./workflowValue.ts";

const strict = <S extends Schema.Top>(schema: S) =>
  schema.annotate({ parseOptions: { errors: "all", onExcessProperty: "error" } });
const TrimmedText = (maximum: number) =>
  Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty(), Schema.isMaxLength(maximum));
const CatalogKey = TrimmedText(200).check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9._/-]{0,198}[a-z0-9])?$/u),
);
const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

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

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Readonly<Record<string, unknown>>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
};

const sha256 = (value: unknown): string =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify(canonicalJson(value)))
    .digest("hex");

export interface MarketingArtifactRegistrySnapshotBody {
  readonly workflow: MarketingWorkflowDefinition;
  readonly stage: MarketingWorkflowStageDefinition;
  readonly artifactDefinition: MarketingArtifactDefinition;
  readonly family: MarketingArtifactFamilyRegistration;
  readonly renderer: MarketingArtifactRendererRegistration;
  readonly stageDecisionRule: MarketingStageDecisionRuleRegistration;
}

export const MarketingArtifactRegistrySnapshotSchema = strict(
  Schema.Struct({
    format: Schema.Literal("auldric-marketing-artifact-registry-snapshot-v1"),
    catalogKey: Schema.Literal(MARKETING_WORKFLOW_CATALOG_KEY),
    catalogVersion: PositiveInt,
    manifestSha256: Sha256,
    artifactDefinitionKey: CatalogKey,
    artifactDefinitionVersion: PositiveInt,
    bodySha256: Sha256,
    body: Schema.Json,
    authentication: strict(
      Schema.Struct({
        scheme: Schema.Literal("registered-membership-sha256-v1"),
        authenticatedAtWrite: Schema.Literal(true),
      }),
    ),
  }),
);
export type MarketingArtifactRegistrySnapshot = typeof MarketingArtifactRegistrySnapshotSchema.Type;

const decodeSnapshot = Schema.decodeUnknownOption(MarketingArtifactRegistrySnapshotSchema, {
  onExcessProperty: "error",
});

const bodyForDefinition = (
  definition: MarketingArtifactDefinition,
): MarketingArtifactRegistrySnapshotBody => {
  const workflow = getMarketingWorkflowDefinition(definition.workflowKey, definition.version);
  const stage = getMarketingWorkflowStageDefinition(
    definition.workflowKey,
    definition.stageKey,
    definition.version,
  );
  const family = getMarketingArtifactFamilyRegistration(definition.family, definition.version);
  const renderer = getMarketingArtifactRendererRegistration(
    definition.renderer.key,
    definition.renderer.version,
  );
  const stageDecisionRule = getMarketingStageDecisionRuleRegistration(definition.version);
  if (
    workflow === undefined ||
    stage === undefined ||
    family === undefined ||
    renderer === undefined ||
    stageDecisionRule === undefined
  ) {
    throw new Error(
      `Unregistered Marketing snapshot member: ${definition.key}@${definition.version}`,
    );
  }
  const body: MarketingArtifactRegistrySnapshotBody = {
    workflow,
    stage,
    artifactDefinition: definition,
    family,
    renderer,
    stageDecisionRule,
  };
  return body;
};

export const createMarketingArtifactRegistrySnapshot = (
  definition: MarketingArtifactDefinition,
): MarketingArtifactRegistrySnapshot => {
  const registered = getMarketingArtifactDefinition(definition.key, definition.version);
  if (registered === undefined || !equivalentJson(definition, registered)) {
    throw new Error(
      `Cannot snapshot an unregistered Marketing artifact definition: ${definition.key}@${definition.version}`,
    );
  }
  const body = bodyForDefinition(registered);
  return deepFreeze({
    format: "auldric-marketing-artifact-registry-snapshot-v1",
    catalogKey: MARKETING_WORKFLOW_CATALOG_KEY,
    catalogVersion: registered.version,
    manifestSha256: MARKETING_WORKFLOW_GOLDEN_MANIFEST_SHA256,
    artifactDefinitionKey: registered.key,
    artifactDefinitionVersion: registered.version,
    bodySha256: sha256(body),
    body: body as unknown as MarketingCanonicalJson,
    authentication: {
      scheme: "registered-membership-sha256-v1",
      authenticatedAtWrite: true,
    },
  });
};

export type MarketingArtifactSnapshotValidationResult =
  | {
      readonly valid: true;
      readonly snapshot: MarketingArtifactRegistrySnapshot;
      readonly body: MarketingArtifactRegistrySnapshotBody;
    }
  | { readonly valid: false; readonly reason: string };

export const validateMarketingArtifactRegistrySnapshot = (
  input: unknown,
  options: {
    readonly mode?: "write-current" | "historical-read";
    /** Compatibility fixture only affects read eligibility; it never registers a new version. */
    readonly activeCatalogVersion?: number;
  } = {},
): MarketingArtifactSnapshotValidationResult => {
  const decoded = decodeSnapshot(input);
  if (Option.isNone(decoded)) {
    return { valid: false, reason: "snapshot-envelope-invalid" };
  }
  const claimed = decoded.value;
  const registered = getMarketingArtifactDefinition(
    claimed.artifactDefinitionKey,
    claimed.artifactDefinitionVersion,
  );
  if (registered === undefined) {
    return { valid: false, reason: "snapshot-definition-unregistered" };
  }
  const expected = createMarketingArtifactRegistrySnapshot(registered);
  if (!equivalentJson(claimed, expected)) {
    return { valid: false, reason: "snapshot-registry-authentication-failed" };
  }
  const activeCatalogVersion = options.activeCatalogVersion ?? MARKETING_WORKFLOW_CATALOG_VERSION;
  if (claimed.catalogVersion > activeCatalogVersion) {
    return { valid: false, reason: "snapshot-from-future-catalog" };
  }
  if (
    (options.mode ?? "write-current") === "write-current" &&
    claimed.catalogVersion !== MARKETING_WORKFLOW_CATALOG_VERSION
  ) {
    return { valid: false, reason: "snapshot-not-active-for-write" };
  }
  return { valid: true, snapshot: expected, body: bodyForDefinition(registered) };
};

export const MarketingArtifactDecision = strict(
  Schema.Struct({
    key: CatalogKey,
    headline: TrimmedText(2_000),
    recommendation: TrimmedText(4_000),
    rationale: Schema.Array(TrimmedText(2_000)).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(32),
    ),
    evidenceClaimKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
    assumptionKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
    decisionRuleKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
    confidence: Schema.Literals(["low", "medium", "high"]),
  }),
);
export type MarketingArtifactDecision = typeof MarketingArtifactDecision.Type;

export const MarketingArtifactEvidenceClaim = strict(
  Schema.Struct({
    key: CatalogKey,
    claim: TrimmedText(4_000),
    sources: Schema.Array(MarketingSourceLineageReferenceSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(32),
    ),
    strength: Schema.Literals(["direct", "corroborated", "inferred"]),
    relation: Schema.Literals(["support", "conflict", "disconfirm"]),
    confidence: Schema.Literals(["low", "medium", "high"]),
    affectedFieldPaths: Schema.Array(TrimmedText(500)).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
    ),
    counterEvidenceClaimKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(32)),
  }),
);
export type MarketingArtifactEvidenceClaim = typeof MarketingArtifactEvidenceClaim.Type;

export const MarketingArtifactAssumption = strict(
  Schema.Struct({
    key: CatalogKey,
    statement: TrimmedText(4_000),
    basis: TrimmedText(4_000),
    confidence: Schema.Literals(["low", "medium", "high"]),
    validationActionKey: Schema.optionalKey(CatalogKey),
    affectedFieldPaths: Schema.Array(TrimmedText(500)).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
    ),
  }),
);
export type MarketingArtifactAssumption = typeof MarketingArtifactAssumption.Type;

export const MarketingArtifactDependency = strict(
  Schema.Struct({
    key: CatalogKey,
    fromKey: CatalogKey,
    toKey: CatalogKey,
    kind: Schema.Literals(["requires", "blocks", "informs", "conflicts-with", "rolls-up-to"]),
    critical: Schema.Boolean,
    rationale: TrimmedText(4_000),
  }),
);
export type MarketingArtifactDependency = typeof MarketingArtifactDependency.Type;

export const MarketingArtifactCalculation = strict(
  Schema.Struct({
    key: CatalogKey,
    formula: strict(Schema.Struct({ key: CatalogKey, version: PositiveInt })),
    inputs: Schema.Array(
      strict(
        Schema.Struct({
          key: CatalogKey,
          label: TrimmedText(500),
          value: MarketingArtifactTypedValue,
          evidenceClaimKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(32)),
          assumptionKey: Schema.optionalKey(CatalogKey),
        }),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
    result: MarketingArtifactTypedValue,
    evidenceClaimKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
    assumptionKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
    evaluation: Schema.Literal("declared-result-requires-review"),
  }),
);
export type MarketingArtifactCalculation = typeof MarketingArtifactCalculation.Type;

export const MarketingArtifactDecisionRule = strict(
  Schema.Struct({
    key: CatalogKey,
    rule: strict(Schema.Struct({ key: CatalogKey, version: PositiveInt })),
    label: TrimmedText(500),
    conditions: Schema.Array(
      strict(
        Schema.Struct({
          fieldPath: TrimmedText(500),
          operator: Schema.Literals(["eq", "neq", "gt", "gte", "lt", "lte", "in", "exists"]),
          value: Schema.optionalKey(
            Schema.Union([MarketingArtifactTypedValue, Schema.Array(MarketingArtifactTypedValue)]),
          ),
        }).check(
          Schema.makeFilter(({ operator, value }) => {
            if (operator === "exists") {
              return value === undefined
                ? undefined
                : "An existence rule condition cannot carry a comparison value.";
            }
            return value === undefined
              ? "A comparison rule condition requires a value."
              : undefined;
          }),
        ),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
    outcome: TrimmedText(4_000),
    rationale: TrimmedText(4_000),
    provenance: Schema.Literals(["source-derived", "auldric-policy", "team-approved"]),
    evidenceClaimKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
  }),
);
export type MarketingArtifactDecisionRule = typeof MarketingArtifactDecisionRule.Type;

export const MarketingArtifactRisk = strict(
  Schema.Struct({
    key: CatalogKey,
    statement: TrimmedText(4_000),
    likelihood: Schema.Literals(["low", "medium", "high"]),
    impact: Schema.Literals(["low", "medium", "high", "critical"]),
    trigger: Schema.optionalKey(TrimmedText(2_000)),
    mitigation: Schema.optionalKey(TrimmedText(4_000)),
    evidenceClaimKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
  }),
);
export type MarketingArtifactRisk = typeof MarketingArtifactRisk.Type;

export const MarketingArtifactMissingInput = strict(
  Schema.Struct({
    key: CatalogKey,
    description: TrimmedText(4_000),
    blocking: Schema.Boolean,
    affectedFieldPaths: Schema.Array(TrimmedText(500)).check(Schema.isMaxLength(64)),
    resolutionActionKey: Schema.optionalKey(CatalogKey),
  }),
);
export type MarketingArtifactMissingInput = typeof MarketingArtifactMissingInput.Type;

export const MarketingArtifactNextAction = strict(
  Schema.Struct({
    key: CatalogKey,
    action: TrimmedText(4_000),
    owner: strict(
      Schema.Struct({
        key: CatalogKey,
        label: TrimmedText(500),
        kind: Schema.Literals(["person", "team", "role", "auldric"]),
      }),
    ),
    output: TrimmedText(2_000),
    completionPoint: TrimmedText(2_000),
    successSignal: TrimmedText(2_000),
    dependencyKeys: Schema.Array(CatalogKey).check(Schema.isMaxLength(64)),
  }),
);
export type MarketingArtifactNextAction = typeof MarketingArtifactNextAction.Type;

export const MarketingArtifactContentReadinessState = Schema.Literals([
  "missing",
  "invalid",
  "blocked",
  "needs-sources",
  "partial",
  "ready",
]);
export type MarketingArtifactContentReadinessState =
  typeof MarketingArtifactContentReadinessState.Type;

export const MarketingArtifactFreshnessState = Schema.Literals(["unknown", "current", "stale"]);
export type MarketingArtifactFreshnessState = typeof MarketingArtifactFreshnessState.Type;

export const MarketingArtifactReviewState = Schema.Literals([
  "unreviewed",
  "changes-requested",
  "accepted",
]);
export type MarketingArtifactReviewState = typeof MarketingArtifactReviewState.Type;

const RollupTarget = strict(
  Schema.Struct({
    artifactId: MarketingArtifactId,
    revision: MarketingCanonicalRevisionReferenceSchema,
  }),
);

export const MarketingStepArtifactRollupEntry = strict(
  Schema.Struct({
    stepDefinitionKey: CatalogKey,
    requirement: Schema.Literals(["required", "optional"]),
    artifact: Schema.optionalKey(RollupTarget),
    contentReadiness: MarketingArtifactContentReadinessState,
    freshness: MarketingArtifactFreshnessState,
    review: MarketingArtifactReviewState,
  }).check(
    Schema.makeFilter(({ artifact, contentReadiness, freshness, review }) => {
      if (artifact === undefined) {
        return contentReadiness === "missing" && freshness === "unknown" && review === "unreviewed"
          ? undefined
          : "A missing child must use the canonical missing/unknown/unreviewed axes.";
      }
      return contentReadiness === "missing"
        ? "A present child cannot claim missing content readiness."
        : undefined;
    }),
  ),
);
export type MarketingStepArtifactRollupEntry = typeof MarketingStepArtifactRollupEntry.Type;

export const MarketingStageDecisionState = Schema.Literals([
  "incomplete",
  "blocked",
  "needs-sources",
  "partial",
  "freshness-pending",
  "stale",
  "ready-for-review",
  "decision-ready",
]);
export type MarketingStageDecisionState = typeof MarketingStageDecisionState.Type;

export const MarketingStageDecisionProjection = strict(
  Schema.Struct({
    kind: Schema.Literal("marketing-stage-decision"),
    projectionVersion: Schema.Literal(1),
    rule: strict(
      Schema.Struct({
        key: Schema.Literal("marketing/stage-decision"),
        version: PositiveInt,
      }),
    ),
    workflowKey: Schema.Literals(["marketing-strategy", "gtm"]),
    stageKey: CatalogKey,
    parentArtifactDefinitionKey: CatalogKey,
    status: MarketingStageDecisionState,
    complete: Schema.Boolean,
    requiredChildCount: NonNegativeInt,
    presentRequiredChildCount: NonNegativeInt,
    acceptedRequiredReviewCount: NonNegativeInt,
    entries: Schema.Array(MarketingStepArtifactRollupEntry).check(Schema.isMaxLength(100)),
  }),
);
export type MarketingStageDecisionProjection = typeof MarketingStageDecisionProjection.Type;

export const MarketingWorkflowArtifactPayload = strict(
  Schema.Struct({
    kind: Schema.Literal("marketing-workflow-artifact"),
    payloadVersion: Schema.Literal(1),
    artifactDefinitionKey: CatalogKey,
    registrySnapshot: MarketingArtifactRegistrySnapshotSchema,
    title: TrimmedText(500),
    summary: TrimmedText(8_000),
    decisions: Schema.Array(MarketingArtifactDecision).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(32),
    ),
    evidenceClaims: Schema.Array(MarketingArtifactEvidenceClaim).check(Schema.isMaxLength(128)),
    assumptions: Schema.Array(MarketingArtifactAssumption).check(Schema.isMaxLength(128)),
    dependencies: Schema.Array(MarketingArtifactDependency).check(Schema.isMaxLength(256)),
    calculations: Schema.Array(MarketingArtifactCalculation).check(Schema.isMaxLength(128)),
    decisionRules: Schema.Array(MarketingArtifactDecisionRule).check(Schema.isMaxLength(128)),
    risks: Schema.Array(MarketingArtifactRisk).check(Schema.isMaxLength(128)),
    missingInputs: Schema.Array(MarketingArtifactMissingInput).check(Schema.isMaxLength(128)),
    nextActions: Schema.Array(MarketingArtifactNextAction).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(128),
    ),
    extension: strict(
      Schema.Struct({
        schemaKey: CatalogKey,
        schemaVersion: Schema.Literal(1),
        records: Schema.Array(MarketingArtifactExtensionRecord).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(500),
        ),
      }),
    ),
    familyPayload: MarketingArtifactFamilyPayload,
    stepArtifactRollup: Schema.optionalKey(MarketingStageDecisionProjection),
  }),
);
export type MarketingWorkflowArtifactPayload = typeof MarketingWorkflowArtifactPayload.Type;

export type MarketingArtifactValidationIssueCode =
  | "invalid-payload-envelope"
  | "registry-snapshot-invalid"
  | "artifact-definition-mismatch"
  | "family-payload-mismatch"
  | "extension-profile-mismatch"
  | "extension-record-count-invalid"
  | "duplicate-key"
  | "duplicate-reference"
  | "corroboration-invalid"
  | "reference-missing"
  | "record-fields-mismatch"
  | "typed-field-invalid"
  | "record-claim-unqualified"
  | "decision-unqualified"
  | "affected-field-path-invalid"
  | "source-lineage-mismatch"
  | "child-rollup-forbidden"
  | "parent-rollup-required"
  | "rollup-mismatch";

export interface MarketingArtifactValidationIssue {
  readonly code: MarketingArtifactValidationIssueCode;
  readonly path: string;
  readonly message: string;
}

export type MarketingArtifactValidationResult =
  | {
      readonly valid: true;
      readonly payload: MarketingWorkflowArtifactPayload;
      readonly definition: MarketingArtifactDefinition;
      readonly snapshot: MarketingArtifactRegistrySnapshot;
      readonly registryBody: MarketingArtifactRegistrySnapshotBody;
    }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactValidationIssue> };

const decodePayload = Schema.decodeUnknownOption(MarketingWorkflowArtifactPayload, {
  onExcessProperty: "error",
});

const issue = (
  code: MarketingArtifactValidationIssueCode,
  path: string,
  message: string,
): MarketingArtifactValidationIssue => ({ code, path, message });

const referenceKey = (reference: MarketingSourceLineageReference): string =>
  `${reference.sourceId}/${reference.revision.revisionId}@${reference.revision.version}`;

const uniqueKeySet = <T>(
  entries: ReadonlyArray<T>,
  keyOf: (entry: T) => string,
  path: string,
  issues: MarketingArtifactValidationIssue[],
): Set<string> => {
  const keys = new Set<string>();
  entries.forEach((entry, index) => {
    const key = keyOf(entry);
    if (keys.has(key)) {
      issues.push(issue("duplicate-key", `${path}[${index}]`, `Duplicate key ${key}.`));
    }
    keys.add(key);
  });
  return keys;
};

const validateUniqueReferences = (
  values: ReadonlyArray<string>,
  path: string,
  issues: MarketingArtifactValidationIssue[],
): void => {
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (seen.has(value)) {
      issues.push(
        issue("duplicate-reference", `${path}[${index}]`, `Duplicate reference ${value}.`),
      );
    }
    seen.add(value);
  });
};

const requireReferences = (
  values: ReadonlyArray<string>,
  known: ReadonlySet<string>,
  path: string,
  issues: MarketingArtifactValidationIssue[],
): void => {
  validateUniqueReferences(values, path, issues);
  values.forEach((value, index) => {
    if (!known.has(value)) {
      issues.push(issue("reference-missing", `${path}[${index}]`, `Unknown reference ${value}.`));
    }
  });
};

const validateExtension = (
  payload: MarketingWorkflowArtifactPayload,
  definition: MarketingArtifactDefinition,
  evidenceKeys: ReadonlySet<string>,
  assumptionKeys: ReadonlySet<string>,
  issues: MarketingArtifactValidationIssue[],
): Set<string> => {
  if (
    payload.extension.schemaKey !== definition.extension.key ||
    payload.extension.schemaVersion !== definition.extension.version
  ) {
    issues.push(
      issue(
        "extension-profile-mismatch",
        "extension",
        "The extension must use the exact registered per-profile schema.",
      ),
    );
  }
  if (
    payload.extension.records.length < definition.extension.minimumRecords ||
    payload.extension.records.length > definition.extension.maximumRecords
  ) {
    issues.push(
      issue(
        "extension-record-count-invalid",
        "extension.records",
        "The extension record count is outside this profile's registered bounds.",
      ),
    );
  }
  const recordKeys = uniqueKeySet(
    payload.extension.records,
    ({ key }) => key,
    "extension.records",
    issues,
  );
  const expectedFieldKeys = definition.fields.map(({ key }) => key).toSorted(compareText);
  payload.extension.records.forEach((record, recordIndex) => {
    const actualFieldKeys = Object.keys(record.fields).toSorted(compareText);
    if (!equivalentJson(actualFieldKeys, expectedFieldKeys)) {
      issues.push(
        issue(
          "record-fields-mismatch",
          `extension.records[${recordIndex}].fields`,
          "Extension fields must exactly match the registered profile.",
        ),
      );
    }
    for (const field of definition.fields) {
      const validation = validateMarketingArtifactFieldValue(
        definition.key,
        field,
        record.fields[field.key],
      );
      if (!validation.valid) {
        validation.issues.forEach(({ message }) =>
          issues.push(
            issue(
              "typed-field-invalid",
              `extension.records[${recordIndex}].fields.${field.key}`,
              message,
            ),
          ),
        );
      }
    }
    requireReferences(
      record.evidenceClaimKeys,
      evidenceKeys,
      `extension.records[${recordIndex}].evidenceClaimKeys`,
      issues,
    );
    requireReferences(
      record.assumptionKeys,
      assumptionKeys,
      `extension.records[${recordIndex}].assumptionKeys`,
      issues,
    );
    if (record.evidenceClaimKeys.length === 0 && record.assumptionKeys.length === 0) {
      issues.push(
        issue(
          "record-claim-unqualified",
          `extension.records[${recordIndex}]`,
          "Every profile record must cite evidence or an explicit assumption.",
        ),
      );
    }
  });
  return recordKeys;
};

const validateAffectedFieldPaths = (
  payload: MarketingWorkflowArtifactPayload,
  definition: MarketingArtifactDefinition,
  issues: MarketingArtifactValidationIssue[],
): void => {
  const registeredFields = new Set(definition.fields.map(({ key }) => key));
  const validatePaths = (paths: ReadonlyArray<string>, path: string): void => {
    paths.forEach((fieldPath, index) => {
      const match = /^extension\.records\[(\d+)\]\.fields\.([a-z0-9_]+)$/u.exec(fieldPath);
      const recordIndex = match === null ? Number.NaN : Number(match[1]);
      const fieldKey = match?.[2];
      if (
        !Number.isSafeInteger(recordIndex) ||
        recordIndex < 0 ||
        recordIndex >= payload.extension.records.length ||
        fieldKey === undefined ||
        !registeredFields.has(fieldKey)
      ) {
        issues.push(
          issue(
            "affected-field-path-invalid",
            `${path}[${index}]`,
            `Affected field path ${fieldPath} does not resolve to a registered profile field.`,
          ),
        );
      }
    });
  };
  payload.evidenceClaims.forEach((claim, index) =>
    validatePaths(claim.affectedFieldPaths, `evidenceClaims[${index}].affectedFieldPaths`),
  );
  payload.assumptions.forEach((assumption, index) =>
    validatePaths(assumption.affectedFieldPaths, `assumptions[${index}].affectedFieldPaths`),
  );
  payload.missingInputs.forEach((missing, index) =>
    validatePaths(missing.affectedFieldPaths, `missingInputs[${index}].affectedFieldPaths`),
  );
  payload.decisionRules.forEach((rule, ruleIndex) =>
    rule.conditions.forEach((condition, conditionIndex) =>
      validatePaths(
        [condition.fieldPath],
        `decisionRules[${ruleIndex}].conditions[${conditionIndex}].fieldPath`,
      ),
    ),
  );
};

const validateFamilyReferences = (
  payload: MarketingWorkflowArtifactPayload,
  recordKeys: ReadonlySet<string>,
  evidenceKeys: ReadonlySet<string>,
  decisionKeys: ReadonlySet<string>,
  dependencyKeys: ReadonlySet<string>,
  calculationKeys: ReadonlySet<string>,
  ruleKeys: ReadonlySet<string>,
  actionKeys: ReadonlySet<string>,
  issues: MarketingArtifactValidationIssue[],
): void => {
  const family = payload.familyPayload;
  if (family.family === "document-brief") {
    uniqueKeySet(family.sections, ({ key }) => key, "familyPayload.sections", issues);
    family.sections.forEach((section, index) => {
      requireReferences(
        section.evidenceClaimKeys,
        evidenceKeys,
        `familyPayload.sections[${index}].evidenceClaimKeys`,
        issues,
      );
      requireReferences(
        section.decisionKeys,
        decisionKeys,
        `familyPayload.sections[${index}].decisionKeys`,
        issues,
      );
    });
    return;
  }
  if (family.family === "scorecard") {
    uniqueKeySet(family.dimensions, ({ key }) => key, "familyPayload.dimensions", issues);
    family.dimensions.forEach((dimension, index) => {
      requireReferences(
        dimension.evidenceClaimKeys,
        evidenceKeys,
        `familyPayload.dimensions[${index}].evidenceClaimKeys`,
        issues,
      );
      requireReferences(
        dimension.nextActionKeys,
        actionKeys,
        `familyPayload.dimensions[${index}].nextActionKeys`,
        issues,
      );
    });
    requireReferences(
      family.calculationKeys,
      calculationKeys,
      "familyPayload.calculationKeys",
      issues,
    );
    requireReferences(family.decisionRuleKeys, ruleKeys, "familyPayload.decisionRuleKeys", issues);
    return;
  }
  if (family.family === "dashboard") {
    const metricKeys = uniqueKeySet(
      family.metrics,
      ({ key }) => key,
      "familyPayload.metrics",
      issues,
    );
    family.metrics.forEach((metric, index) =>
      requireReferences(
        metric.evidenceClaimKeys,
        evidenceKeys,
        `familyPayload.metrics[${index}].evidenceClaimKeys`,
        issues,
      ),
    );
    requireReferences(
      family.calculationKeys,
      calculationKeys,
      "familyPayload.calculationKeys",
      issues,
    );
    uniqueKeySet(family.insights, ({ key }) => key, "familyPayload.insights", issues);
    family.insights.forEach((insight, index) => {
      requireReferences(
        insight.metricKeys,
        metricKeys,
        `familyPayload.insights[${index}].metricKeys`,
        issues,
      );
      requireReferences(
        insight.evidenceClaimKeys,
        evidenceKeys,
        `familyPayload.insights[${index}].evidenceClaimKeys`,
        issues,
      );
    });
    return;
  }
  if (family.family === "table-matrix") {
    requireReferences(family.rowKeys, recordKeys, "familyPayload.rowKeys", issues);
    requireReferences(
      family.calculationKeys,
      calculationKeys,
      "familyPayload.calculationKeys",
      issues,
    );
    if (family.ranking !== undefined) {
      for (const [rowKey, scoreKey] of Object.entries(family.ranking.scoreKeyByRowKey)) {
        requireReferences([rowKey], recordKeys, "familyPayload.ranking.rowKey", issues);
        if (!family.scoreKeys.includes(scoreKey)) {
          issues.push(
            issue(
              "reference-missing",
              `familyPayload.ranking.scoreKeyByRowKey.${rowKey}`,
              `Unknown score reference ${scoreKey}.`,
            ),
          );
        }
      }
    }
    return;
  }
  if (family.family === "canvas") {
    const zoneKeys = uniqueKeySet(family.zones, ({ key }) => key, "familyPayload.zones", issues);
    uniqueKeySet(family.nodes, ({ key }) => key, "familyPayload.nodes", issues);
    family.nodes.forEach((node, index) => {
      requireReferences([node.zoneKey], zoneKeys, `familyPayload.nodes[${index}].zoneKey`, issues);
      requireReferences(
        [node.recordKey],
        recordKeys,
        `familyPayload.nodes[${index}].recordKey`,
        issues,
      );
      requireReferences(
        node.evidenceClaimKeys,
        evidenceKeys,
        `familyPayload.nodes[${index}].evidenceClaimKeys`,
        issues,
      );
    });
    requireReferences(
      family.dependencyKeys,
      dependencyKeys,
      "familyPayload.dependencyKeys",
      issues,
    );
    return;
  }
  if (family.family === "plan") {
    const itemKeys = uniqueKeySet(family.items, ({ key }) => key, "familyPayload.items", issues);
    family.items.forEach((item, index) => {
      requireReferences(
        [item.recordKey],
        recordKeys,
        `familyPayload.items[${index}].recordKey`,
        issues,
      );
      if (item.parentKey !== undefined) {
        requireReferences(
          [item.parentKey],
          itemKeys,
          `familyPayload.items[${index}].parentKey`,
          issues,
        );
      }
      requireReferences(
        item.dependencyKeys,
        dependencyKeys,
        `familyPayload.items[${index}].dependencyKeys`,
        issues,
      );
      requireReferences(
        item.decisionRuleKeys,
        ruleKeys,
        `familyPayload.items[${index}].decisionRuleKeys`,
        issues,
      );
    });
    uniqueKeySet(family.milestones, ({ key }) => key, "familyPayload.milestones", issues);
    family.milestones.forEach((milestone, index) =>
      requireReferences(
        milestone.itemKeys,
        itemKeys,
        `familyPayload.milestones[${index}].itemKeys`,
        issues,
      ),
    );
    requireReferences(family.decisionGateKeys, ruleKeys, "familyPayload.decisionGateKeys", issues);
    return;
  }
  uniqueKeySet(family.cards, ({ key }) => key, "familyPayload.cards", issues);
  family.cards.forEach((card, index) => {
    requireReferences(
      [card.recordKey],
      recordKeys,
      `familyPayload.cards[${index}].recordKey`,
      issues,
    );
    requireReferences(
      card.dependencyKeys,
      dependencyKeys,
      `familyPayload.cards[${index}].dependencyKeys`,
      issues,
    );
    requireReferences(
      card.evidenceClaimKeys,
      evidenceKeys,
      `familyPayload.cards[${index}].evidenceClaimKeys`,
      issues,
    );
  });
};

export const MarketingChildRollupInput = strict(
  Schema.Struct({
    stepDefinitionKey: CatalogKey,
    artifact: RollupTarget,
    contentReadiness: Schema.Literals(["invalid", "blocked", "needs-sources", "partial", "ready"]),
    freshness: MarketingArtifactFreshnessState,
    review: MarketingArtifactReviewState,
  }),
);
export type MarketingChildRollupInput = typeof MarketingChildRollupInput.Type;

const decodeMarketingChildRollupInputs = Schema.decodeUnknownOption(
  Schema.Array(MarketingChildRollupInput).check(Schema.isMaxLength(100)),
  { onExcessProperty: "error" },
);

export type BuildMarketingStageDecisionResult =
  | { readonly valid: true; readonly decision: MarketingStageDecisionProjection }
  | { readonly valid: false; readonly issues: ReadonlyArray<string> };

const stageDecisionStatusV1 = (
  entries: ReadonlyArray<MarketingStepArtifactRollupEntry>,
): MarketingStageDecisionState => {
  const required = entries.filter(({ requirement }) => requirement === "required");
  const presentOptional = entries.filter(
    ({ requirement, artifact }) => requirement === "optional" && artifact !== undefined,
  );
  if (required.some(({ artifact }) => artifact === undefined)) return "incomplete";
  if (required.some(({ contentReadiness }) => ["invalid", "blocked"].includes(contentReadiness))) {
    return "blocked";
  }
  if (required.some(({ contentReadiness }) => contentReadiness === "needs-sources")) {
    return "needs-sources";
  }
  if (
    required.some(({ contentReadiness }) => contentReadiness === "partial") ||
    presentOptional.some(({ contentReadiness }) => contentReadiness !== "ready")
  ) {
    return "partial";
  }
  if (required.some(({ freshness }) => freshness === "unknown")) return "freshness-pending";
  if (
    required.some(({ freshness }) => freshness === "stale") ||
    presentOptional.some(({ freshness }) => freshness !== "current")
  ) {
    return "stale";
  }
  if (
    required.some(({ review }) => review !== "accepted") ||
    presentOptional.some(({ review }) => review !== "accepted")
  ) {
    return "ready-for-review";
  }
  return "decision-ready";
};

type MarketingStageDecisionEvaluator = (
  entries: ReadonlyArray<MarketingStepArtifactRollupEntry>,
) => MarketingStageDecisionState;

const stageDecisionEvaluators: Readonly<Record<string, MarketingStageDecisionEvaluator>> =
  Object.freeze({ "marketing/stage-decision@1": stageDecisionStatusV1 });

interface MarketingStageDecisionContext {
  readonly workflowKey: MarketingWorkflowKey;
  readonly stageKey: string;
  readonly parentArtifactDefinitionKey: string;
  readonly memberships: ReadonlyArray<{
    readonly stepDefinitionKey: string;
    readonly requirement: MarketingStepRequirement;
  }>;
  readonly rule: MarketingStageDecisionRuleRegistration;
}

const buildMarketingStageDecisionForContext = (
  context: MarketingStageDecisionContext,
  input: unknown,
): BuildMarketingStageDecisionResult => {
  const decoded = decodeMarketingChildRollupInputs(input);
  if (Option.isNone(decoded)) {
    return { valid: false, issues: ["Child rollup input is not a strict registered shape."] };
  }
  const children = decoded.value;
  const evaluator = stageDecisionEvaluators[`${context.rule.key}@${context.rule.version}`];
  if (evaluator === undefined) {
    return {
      valid: false,
      issues: [
        `Unregistered Marketing stage-decision rule ${context.rule.key}@${context.rule.version}.`,
      ],
    };
  }
  const membershipByKey = new Map(
    context.memberships.map((membership) => [membership.stepDefinitionKey, membership]),
  );
  if (membershipByKey.size !== context.memberships.length) {
    return { valid: false, issues: ["Stage decision context contains duplicate memberships."] };
  }
  const byKey = new Map<string, MarketingChildRollupInput>();
  const targetKeys = new Set<string>();
  const issues: string[] = [];
  for (const child of children) {
    if (byKey.has(child.stepDefinitionKey)) {
      issues.push(`Duplicate child input ${child.stepDefinitionKey}.`);
    }
    if (!membershipByKey.has(child.stepDefinitionKey)) {
      issues.push(`Child does not belong to stage ${child.stepDefinitionKey}.`);
    }
    const target = `${child.artifact.artifactId}/${child.artifact.revision.revisionId}@${child.artifact.revision.version}`;
    if (targetKeys.has(target)) issues.push(`Duplicate child revision target ${target}.`);
    targetKeys.add(target);
    byKey.set(child.stepDefinitionKey, child);
  }
  if (issues.length > 0) return { valid: false, issues: issues.toSorted(compareText) };
  const entries = context.memberships.map(
    ({ stepDefinitionKey, requirement }): MarketingStepArtifactRollupEntry => {
      const child = byKey.get(stepDefinitionKey);
      if (child === undefined) {
        return {
          stepDefinitionKey,
          requirement,
          contentReadiness: "missing",
          freshness: "unknown",
          review: "unreviewed",
        };
      }
      return {
        stepDefinitionKey,
        requirement,
        artifact: child.artifact,
        contentReadiness: child.contentReadiness,
        freshness: child.freshness,
        review: child.review,
      };
    },
  );
  const required = entries.filter(({ requirement }) => requirement === "required");
  const presentRequired = required.filter(({ artifact }) => artifact !== undefined);
  return {
    valid: true,
    decision: {
      kind: "marketing-stage-decision",
      projectionVersion: 1,
      rule: { key: context.rule.key, version: context.rule.version },
      workflowKey: context.workflowKey,
      stageKey: context.stageKey,
      parentArtifactDefinitionKey: context.parentArtifactDefinitionKey,
      status: evaluator(entries),
      complete: presentRequired.length === required.length,
      requiredChildCount: required.length,
      presentRequiredChildCount: presentRequired.length,
      acceptedRequiredReviewCount: required.filter(({ review }) => review === "accepted").length,
      entries,
    },
  };
};

const membershipsForParent = (
  parent: MarketingParentArtifactDefinition,
): MarketingStageDecisionContext["memberships"] | undefined => {
  const required = new Set(parent.requiredStepDefinitionKeys);
  const optional = new Set(parent.optionalStepDefinitionKeys);
  if (
    required.size !== parent.requiredStepDefinitionKeys.length ||
    optional.size !== parent.optionalStepDefinitionKeys.length ||
    [...required].some((key) => optional.has(key)) ||
    parent.expectedStepDefinitionKeys.some((key) => !required.has(key) && !optional.has(key)) ||
    parent.expectedStepDefinitionKeys.length !== required.size + optional.size
  ) {
    return undefined;
  }
  return parent.expectedStepDefinitionKeys.map((stepDefinitionKey) => ({
    stepDefinitionKey,
    requirement: required.has(stepDefinitionKey) ? ("required" as const) : ("optional" as const),
  }));
};

export const buildMarketingStageDecision = (
  workflowKey: MarketingWorkflowKey,
  stageKey: string,
  children: unknown,
): BuildMarketingStageDecisionResult => {
  const stage = getMarketingWorkflowStageDefinition(workflowKey, stageKey);
  if (stage === undefined) {
    return { valid: false, issues: [`Unregistered Marketing stage ${workflowKey}/${stageKey}.`] };
  }
  const parent = getMarketingArtifactDefinition(stage.parentArtifactDefinitionKey, stage.version);
  const rule = getMarketingStageDecisionRuleRegistration(stage.version);
  const memberships = parent?.kind === "parent" ? membershipsForParent(parent) : undefined;
  if (parent?.kind !== "parent" || rule === undefined || memberships === undefined) {
    return {
      valid: false,
      issues: [`Incomplete Marketing stage registry ${workflowKey}/${stageKey}.`],
    };
  }
  return buildMarketingStageDecisionForContext(
    {
      workflowKey,
      stageKey,
      parentArtifactDefinitionKey: parent.key,
      memberships,
      rule,
    },
    children,
  );
};

const validateRollup = (
  payload: MarketingWorkflowArtifactPayload,
  registryBody: MarketingArtifactRegistrySnapshotBody,
  issues: MarketingArtifactValidationIssue[],
): void => {
  const definition = registryBody.artifactDefinition;
  if (definition.kind === "step") {
    if (payload.stepArtifactRollup !== undefined) {
      issues.push(
        issue(
          "child-rollup-forbidden",
          "stepArtifactRollup",
          "A child artifact cannot roll up children.",
        ),
      );
    }
    return;
  }
  const rollup = payload.stepArtifactRollup;
  if (rollup === undefined) {
    issues.push(
      issue(
        "parent-rollup-required",
        "stepArtifactRollup",
        "A parent requires an exact stage decision.",
      ),
    );
    return;
  }
  const inputs: MarketingChildRollupInput[] = rollup.entries.flatMap((entry) =>
    entry.artifact === undefined
      ? []
      : [
          {
            stepDefinitionKey: entry.stepDefinitionKey,
            artifact: entry.artifact,
            contentReadiness: entry.contentReadiness as Exclude<
              MarketingArtifactContentReadinessState,
              "missing"
            >,
            freshness: entry.freshness,
            review: entry.review,
          },
        ],
  );
  const memberships = membershipsForParent(definition);
  if (memberships === undefined) {
    issues.push(
      issue(
        "rollup-mismatch",
        "registrySnapshot.body.artifactDefinition",
        "The saved parent membership is not an exact required/optional partition.",
      ),
    );
    return;
  }
  const expected = buildMarketingStageDecisionForContext(
    {
      workflowKey: registryBody.workflow.key,
      stageKey: registryBody.stage.key,
      parentArtifactDefinitionKey: definition.key,
      memberships,
      rule: registryBody.stageDecisionRule,
    },
    inputs,
  );
  if (!expected.valid || !equivalentJson(rollup, expected.decision)) {
    issues.push(
      issue(
        "rollup-mismatch",
        "stepArtifactRollup",
        "The parent stage decision must be the exact versioned composite of every registered child axis.",
      ),
    );
  }
};

const validateEnvelopeReferences = (
  payload: MarketingWorkflowArtifactPayload,
  issues: MarketingArtifactValidationIssue[],
): {
  readonly evidenceKeys: ReadonlySet<string>;
  readonly assumptionKeys: ReadonlySet<string>;
  readonly decisionKeys: ReadonlySet<string>;
  readonly dependencyKeys: ReadonlySet<string>;
  readonly calculationKeys: ReadonlySet<string>;
  readonly ruleKeys: ReadonlySet<string>;
  readonly actionKeys: ReadonlySet<string>;
} => {
  const evidenceKeys = uniqueKeySet(
    payload.evidenceClaims,
    ({ key }) => key,
    "evidenceClaims",
    issues,
  );
  const assumptionKeys = uniqueKeySet(payload.assumptions, ({ key }) => key, "assumptions", issues);
  const decisionKeys = uniqueKeySet(payload.decisions, ({ key }) => key, "decisions", issues);
  const dependencyKeys = uniqueKeySet(
    payload.dependencies,
    ({ key }) => key,
    "dependencies",
    issues,
  );
  const calculationKeys = uniqueKeySet(
    payload.calculations,
    ({ key }) => key,
    "calculations",
    issues,
  );
  const ruleKeys = uniqueKeySet(payload.decisionRules, ({ key }) => key, "decisionRules", issues);
  uniqueKeySet(payload.risks, ({ key }) => key, "risks", issues);
  uniqueKeySet(payload.missingInputs, ({ key }) => key, "missingInputs", issues);
  const actionKeys = uniqueKeySet(payload.nextActions, ({ key }) => key, "nextActions", issues);

  payload.evidenceClaims.forEach((claim, index) => {
    validateUniqueReferences(
      claim.sources.map(referenceKey),
      `evidenceClaims[${index}].sources`,
      issues,
    );
    if (claim.strength === "corroborated" && claim.sources.length < 2) {
      issues.push(
        issue(
          "corroboration-invalid",
          `evidenceClaims[${index}].sources`,
          "A corroborated claim requires at least two distinct source revisions.",
        ),
      );
    }
    requireReferences(
      claim.counterEvidenceClaimKeys,
      evidenceKeys,
      `evidenceClaims[${index}].counterEvidenceClaimKeys`,
      issues,
    );
  });
  payload.decisions.forEach((decision, index) => {
    if (decision.evidenceClaimKeys.length === 0 && decision.assumptionKeys.length === 0) {
      issues.push(
        issue(
          "decision-unqualified",
          `decisions[${index}]`,
          "Every decision must cite evidence or an explicit assumption.",
        ),
      );
    }
    requireReferences(
      decision.evidenceClaimKeys,
      evidenceKeys,
      `decisions[${index}].evidenceClaimKeys`,
      issues,
    );
    requireReferences(
      decision.assumptionKeys,
      assumptionKeys,
      `decisions[${index}].assumptionKeys`,
      issues,
    );
    requireReferences(
      decision.decisionRuleKeys,
      ruleKeys,
      `decisions[${index}].decisionRuleKeys`,
      issues,
    );
  });
  payload.assumptions.forEach((assumption, index) => {
    if (assumption.validationActionKey !== undefined) {
      requireReferences(
        [assumption.validationActionKey],
        actionKeys,
        `assumptions[${index}].validationActionKey`,
        issues,
      );
    }
  });
  payload.calculations.forEach((calculation, index) => {
    uniqueKeySet(calculation.inputs, ({ key }) => key, `calculations[${index}].inputs`, issues);
    calculation.inputs.forEach((input, inputIndex) => {
      requireReferences(
        input.evidenceClaimKeys,
        evidenceKeys,
        `calculations[${index}].inputs[${inputIndex}].evidenceClaimKeys`,
        issues,
      );
      if (input.assumptionKey !== undefined) {
        requireReferences(
          [input.assumptionKey],
          assumptionKeys,
          `calculations[${index}].inputs[${inputIndex}].assumptionKey`,
          issues,
        );
      }
    });
    requireReferences(
      calculation.evidenceClaimKeys,
      evidenceKeys,
      `calculations[${index}].evidenceClaimKeys`,
      issues,
    );
    requireReferences(
      calculation.assumptionKeys,
      assumptionKeys,
      `calculations[${index}].assumptionKeys`,
      issues,
    );
  });
  payload.decisionRules.forEach((rule, index) =>
    requireReferences(
      rule.evidenceClaimKeys,
      evidenceKeys,
      `decisionRules[${index}].evidenceClaimKeys`,
      issues,
    ),
  );
  payload.risks.forEach((risk, index) =>
    requireReferences(
      risk.evidenceClaimKeys,
      evidenceKeys,
      `risks[${index}].evidenceClaimKeys`,
      issues,
    ),
  );
  payload.missingInputs.forEach((missing, index) => {
    if (missing.resolutionActionKey !== undefined) {
      requireReferences(
        [missing.resolutionActionKey],
        actionKeys,
        `missingInputs[${index}].resolutionActionKey`,
        issues,
      );
    }
  });
  payload.nextActions.forEach((action, index) =>
    requireReferences(
      action.dependencyKeys,
      dependencyKeys,
      `nextActions[${index}].dependencyKeys`,
      issues,
    ),
  );
  return {
    evidenceKeys,
    assumptionKeys,
    decisionKeys,
    dependencyKeys,
    calculationKeys,
    ruleKeys,
    actionKeys,
  };
};

export interface ValidateMarketingWorkflowArtifactPayloadOptions {
  readonly mode?: "write-current" | "historical-read";
  readonly activeCatalogVersion?: number;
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
        issue(
          "invalid-payload-envelope",
          "$",
          "The artifact does not satisfy the strict versioned Marketing envelope and family payload.",
        ),
      ],
    };
  }
  const payload = decoded.value;
  const issues: MarketingArtifactValidationIssue[] = [];
  const snapshotValidation = validateMarketingArtifactRegistrySnapshot(payload.registrySnapshot, {
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.activeCatalogVersion === undefined
      ? {}
      : { activeCatalogVersion: options.activeCatalogVersion }),
  });
  if (!snapshotValidation.valid) {
    return {
      valid: false,
      issues: [
        issue(
          "registry-snapshot-invalid",
          "registrySnapshot",
          `The registry snapshot is not an authenticated registered entry: ${snapshotValidation.reason}.`,
        ),
      ],
    };
  }
  const snapshot = snapshotValidation.snapshot;
  const registryBody = snapshotValidation.body;
  const definition = registryBody.artifactDefinition;
  if (payload.artifactDefinitionKey !== definition.key) {
    issues.push(
      issue(
        "artifact-definition-mismatch",
        "artifactDefinitionKey",
        "The payload and authenticated definition keys differ.",
      ),
    );
  }
  if (
    options.expectedSchema !== undefined &&
    !equivalentJson(options.expectedSchema, definition.schema)
  ) {
    issues.push(
      issue(
        "artifact-definition-mismatch",
        "registrySnapshot.body.artifactDefinition.schema",
        "The registered schema differs from the canonical write context.",
      ),
    );
  }
  if (
    options.expectedDefinition !== undefined &&
    !equivalentJson(options.expectedDefinition, definition.definition)
  ) {
    issues.push(
      issue(
        "artifact-definition-mismatch",
        "registrySnapshot.body.artifactDefinition.definition",
        "The registered definition differs from the canonical write context.",
      ),
    );
  }
  if (
    payload.familyPayload.family !== definition.family ||
    !marketingArtifactFamilyPayloadMatches(definition.family, payload.familyPayload)
  ) {
    issues.push(
      issue(
        "family-payload-mismatch",
        "familyPayload",
        "The family payload must match the exact registered profile family.",
      ),
    );
  }
  const references = validateEnvelopeReferences(payload, issues);
  const recordKeys = validateExtension(
    payload,
    definition,
    references.evidenceKeys,
    references.assumptionKeys,
    issues,
  );
  validateAffectedFieldPaths(payload, definition, issues);
  validateFamilyReferences(
    payload,
    recordKeys,
    references.evidenceKeys,
    references.decisionKeys,
    references.dependencyKeys,
    references.calculationKeys,
    references.ruleKeys,
    references.actionKeys,
    issues,
  );
  const payloadSourceKeys = new Set(
    payload.evidenceClaims.flatMap(({ sources }) => sources.map(referenceKey)),
  );
  if (options.canonicalSourceLineage !== undefined) {
    const canonicalKeys = options.canonicalSourceLineage.map(referenceKey);
    if (
      new Set(canonicalKeys).size !== canonicalKeys.length ||
      !equivalentJson(
        [...payloadSourceKeys].toSorted(compareText),
        [...new Set(canonicalKeys)].toSorted(compareText),
      )
    ) {
      issues.push(
        issue(
          "source-lineage-mismatch",
          "evidenceClaims",
          "Evidence sources must exactly match unique canonical source-lineage edges.",
        ),
      );
    }
  }
  validateRollup(payload, registryBody, issues);
  if (issues.length > 0) {
    return {
      valid: false,
      issues: issues.toSorted(
        (left, right) => compareText(left.path, right.path) || compareText(left.code, right.code),
      ),
    };
  }
  return { valid: true, payload, definition, snapshot, registryBody };
};

export interface MarketingArtifactContentReadinessProjection {
  readonly kind: "marketing-artifact-content-readiness";
  readonly projectionVersion: 1;
  readonly state: Exclude<MarketingArtifactContentReadinessState, "missing">;
  readonly reasons: ReadonlyArray<string>;
  readonly distinctSourceRevisionCount: number;
  readonly directEvidenceClaimCount: number;
  readonly corroboratedEvidenceClaimCount: number;
}

export const assessMarketingArtifactContentReadiness = (
  input: unknown,
  options: ValidateMarketingWorkflowArtifactPayloadOptions = {},
): MarketingArtifactContentReadinessProjection => {
  const validation = validateMarketingWorkflowArtifactPayload(input, options);
  if (!validation.valid) {
    return {
      kind: "marketing-artifact-content-readiness",
      projectionVersion: 1,
      state: "invalid",
      reasons: validation.issues.map(({ message }) => message),
      distinctSourceRevisionCount: 0,
      directEvidenceClaimCount: 0,
      corroboratedEvidenceClaimCount: 0,
    };
  }
  const { payload, definition } = validation;
  const distinctSourceRevisionCount = new Set(
    payload.evidenceClaims.flatMap(({ sources }) => sources.map(referenceKey)),
  ).size;
  const directEvidenceClaimCount = payload.evidenceClaims.filter(
    ({ strength }) => strength === "direct",
  ).length;
  const corroboratedEvidenceClaimCount = payload.evidenceClaims.filter(
    ({ strength }) => strength === "corroborated",
  ).length;
  const base = {
    kind: "marketing-artifact-content-readiness" as const,
    projectionVersion: 1 as const,
    distinctSourceRevisionCount,
    directEvidenceClaimCount,
    corroboratedEvidenceClaimCount,
  };
  if (payload.missingInputs.some(({ blocking }) => blocking)) {
    return { ...base, state: "blocked", reasons: ["A required input remains blocked."] };
  }
  if (
    distinctSourceRevisionCount < definition.sourceFloor.minimumDistinctSourceRevisions ||
    directEvidenceClaimCount < definition.sourceFloor.minimumDirectEvidenceClaims ||
    corroboratedEvidenceClaimCount < definition.sourceFloor.minimumCorroboratedEvidenceClaims
  ) {
    return {
      ...base,
      state: "needs-sources",
      reasons: ["The registered source-coverage floor is not met."],
    };
  }
  if (payload.assumptions.length > 0 || payload.missingInputs.length > 0) {
    return { ...base, state: "partial", reasons: ["The content remains explicitly qualified."] };
  }
  return { ...base, state: "ready", reasons: [] };
};

export interface MarketingArtifactView {
  readonly renderer: MarketingRegisteredRendererReference;
  readonly projectionKind: MarketingArtifactFamilyRegistration["projectionKind"];
  readonly artifactDefinitionKey: string;
  readonly definitionVersion: number;
  readonly workflowKey: MarketingWorkflowKey;
  readonly stageKey: string;
  readonly family: MarketingArtifactDefinition["family"];
  readonly title: string;
  readonly summary: string;
  readonly contentReadiness: MarketingArtifactContentReadinessProjection;
  readonly familyPayload: MarketingArtifactFamilyPayloadType;
  readonly records: ReadonlyArray<MarketingArtifactExtensionRecordType>;
  readonly stageDecision?: MarketingStageDecisionProjection;
}

export const projectMarketingArtifactView = (
  input: unknown,
  options: Pick<ValidateMarketingWorkflowArtifactPayloadOptions, "activeCatalogVersion"> = {},
):
  | { readonly valid: true; readonly view: MarketingArtifactView }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactValidationIssue> } => {
  const validation = validateMarketingWorkflowArtifactPayload(input, {
    mode: "historical-read",
    ...(options.activeCatalogVersion === undefined
      ? {}
      : { activeCatalogVersion: options.activeCatalogVersion }),
  });
  if (!validation.valid) return validation;
  const { payload, definition, registryBody } = validation;
  return {
    valid: true,
    view: {
      renderer: registryBody.renderer.renderer,
      projectionKind: registryBody.renderer.projectionKind,
      artifactDefinitionKey: definition.key,
      definitionVersion: definition.version,
      workflowKey: definition.workflowKey,
      stageKey: definition.stageKey,
      family: definition.family,
      title: payload.title,
      summary: payload.summary,
      contentReadiness: assessMarketingArtifactContentReadiness(payload, {
        mode: "historical-read",
        ...(options.activeCatalogVersion === undefined
          ? {}
          : { activeCatalogVersion: options.activeCatalogVersion }),
      }),
      familyPayload: payload.familyPayload,
      records: payload.extension.records,
      ...(payload.stepArtifactRollup === undefined
        ? {}
        : { stageDecision: payload.stepArtifactRollup }),
    },
  };
};

export const MarketingArtifactProjectionPayload = strict(
  Schema.Struct({
    kind: Schema.Literal("marketing-artifact-projection"),
    payloadVersion: Schema.Literal(1),
    sourceArtifactDefinitionKey: CatalogKey,
    sourceArtifactDefinitionVersion: PositiveInt,
    sourceRegistryBodySha256: Sha256,
    view: Schema.Json,
  }),
);
export type MarketingArtifactProjectionPayload = typeof MarketingArtifactProjectionPayload.Type;

const decodeProjection = Schema.decodeUnknownOption(MarketingArtifactProjectionPayload, {
  onExcessProperty: "error",
});

export const createMarketingArtifactProjectionPayload = (
  input: unknown,
  options: Pick<ValidateMarketingWorkflowArtifactPayloadOptions, "activeCatalogVersion"> = {},
):
  | { readonly valid: true; readonly payload: MarketingArtifactProjectionPayload }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactValidationIssue> } => {
  const view = projectMarketingArtifactView(input, options);
  if (!view.valid) return view;
  const source = validateMarketingWorkflowArtifactPayload(input, {
    mode: "historical-read",
    ...(options.activeCatalogVersion === undefined
      ? {}
      : { activeCatalogVersion: options.activeCatalogVersion }),
  });
  if (!source.valid) return source;
  return {
    valid: true,
    payload: {
      kind: "marketing-artifact-projection",
      payloadVersion: 1,
      sourceArtifactDefinitionKey: source.definition.key,
      sourceArtifactDefinitionVersion: source.definition.version,
      sourceRegistryBodySha256: source.snapshot.bodySha256,
      view: view.view as unknown as MarketingCanonicalJson,
    },
  };
};

export const validateMarketingArtifactProjectionPayload = (
  input: unknown,
  sourceArtifactPayload: unknown,
  options: Pick<ValidateMarketingWorkflowArtifactPayloadOptions, "activeCatalogVersion"> = {},
):
  | { readonly valid: true; readonly payload: MarketingArtifactProjectionPayload }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactValidationIssue> } => {
  const decoded = decodeProjection(input);
  if (Option.isNone(decoded)) {
    return {
      valid: false,
      issues: [
        issue(
          "invalid-payload-envelope",
          "$",
          "The saved projection does not satisfy its strict versioned envelope.",
        ),
      ],
    };
  }
  const expected = createMarketingArtifactProjectionPayload(sourceArtifactPayload, options);
  if (!expected.valid) return expected;
  if (!equivalentJson(decoded.value, expected.payload)) {
    return {
      valid: false,
      issues: [
        issue(
          "artifact-definition-mismatch",
          "$",
          "The saved projection is not the registered projection of its exact source revision.",
        ),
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
  MarketingParentArtifactDefinition,
  MarketingStepArtifactDefinition,
  MarketingStepRequirement,
};
