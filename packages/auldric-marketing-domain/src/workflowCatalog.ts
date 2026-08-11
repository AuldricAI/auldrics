// @effect-diagnostics nodeBuiltinImport:off - catalog digests authenticate immutable backend registry snapshots.
import * as NodeCrypto from "node:crypto";

import {
  type MarketingCanonicalDefinitionReference,
  MarketingCanonicalRegistryKey,
  type MarketingCanonicalSchemaReference,
  MarketingCanonicalVersion,
  type MarketingRegisteredRendererReference,
} from "./canonical.ts";

export const MARKETING_WORKFLOW_CATALOG_VERSION = 1 as const;
export const MARKETING_WORKFLOW_CATALOG_KEY = "marketing/workflow-catalog" as const;

export const marketingArtifactFamilies = Object.freeze([
  "document-brief",
  "scorecard",
  "dashboard",
  "table-matrix",
  "canvas",
  "plan",
  "portfolio",
] as const);
export type MarketingArtifactFamily = (typeof marketingArtifactFamilies)[number];

export type MarketingWorkflowKey = "marketing-strategy" | "gtm";
export type MarketingStepRequirement = "required" | "optional";
export type MarketingArtifactDefinitionKind = "parent" | "step";
export type MarketingArtifactFieldValueType =
  | "text"
  | "number"
  | "money"
  | "percentage"
  | "enum"
  | "date"
  | "duration";

export type MarketingSourceCapability =
  | "workspace-document"
  | "transcript"
  | "website"
  | "analytics"
  | "crm"
  | "ad-platform"
  | "search-console"
  | "manual-answer"
  | "previous-artifact";

export type MarketingArtifactFieldValueDefinition =
  | { readonly kind: "text"; readonly maximumLength: 4_000 }
  | {
      readonly kind: "number";
      readonly minimum?: number;
      readonly maximum?: number;
      readonly integer: boolean;
    }
  | { readonly kind: "money"; readonly currencyPolicy: "iso-4217" }
  | {
      readonly kind: "percentage";
      readonly scale: "0-to-100";
      readonly minimum: 0;
      readonly maximum: 100;
    }
  | { readonly kind: "enum"; readonly values: ReadonlyArray<string> }
  | { readonly kind: "date"; readonly format: "iso-calendar-date" }
  | {
      readonly kind: "duration";
      readonly minimum: 0;
      readonly units: ReadonlyArray<"days" | "weeks" | "months" | "quarters">;
    };

export interface MarketingArtifactFieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly value: MarketingArtifactFieldValueDefinition;
  readonly required: true;
}

export interface MarketingArtifactSourceFloor {
  readonly key: string;
  readonly profileVersion: 1;
  readonly coveragePolicy: "distinct-canonical-source-revisions";
  readonly minimumDistinctSourceRevisions: number;
  readonly minimumDirectEvidenceClaims: number;
  readonly minimumCorroboratedEvidenceClaims: number;
  readonly acceptedSourceKinds: ReadonlyArray<MarketingSourceCapability>;
  readonly freshnessPolicy: "current-required" | "current-or-explicitly-stale";
  readonly sourceContentUse: "evidence-only";
  readonly requirements: ReadonlyArray<{
    readonly kind: MarketingSourceCapability;
    readonly requirement: "required" | "supporting";
    readonly minimumDistinctSourceRevisions: 0 | 1;
    readonly freshnessPolicy: "current-required" | "current-or-explicitly-stale";
  }>;
}

export interface MarketingStepArtifactDefinition {
  readonly kind: "step";
  readonly key: string;
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly definition: MarketingCanonicalDefinitionReference;
  readonly workflowKey: MarketingWorkflowKey;
  readonly stageKey: string;
  readonly parentArtifactDefinitionKey: string;
  readonly title: string;
  readonly family: MarketingArtifactFamily;
  readonly schema: MarketingCanonicalSchemaReference;
  readonly renderer: MarketingRegisteredRendererReference;
  readonly extension: MarketingArtifactExtensionDefinition;
  readonly requirement: MarketingStepRequirement;
  readonly order: number;
  readonly fields: ReadonlyArray<MarketingArtifactFieldDefinition>;
  readonly sourceFloor: MarketingArtifactSourceFloor;
  /** Audited donor provenance only. It is never a runtime file path or a required customer source. */
  readonly auditedSourceLocator: string;
}

export interface MarketingParentArtifactDefinition {
  readonly kind: "parent";
  readonly key: string;
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly definition: MarketingCanonicalDefinitionReference;
  readonly workflowKey: MarketingWorkflowKey;
  readonly stageKey: string;
  readonly title: string;
  readonly family: MarketingArtifactFamily;
  readonly schema: MarketingCanonicalSchemaReference;
  readonly renderer: MarketingRegisteredRendererReference;
  readonly extension: MarketingArtifactExtensionDefinition;
  readonly fields: ReadonlyArray<MarketingArtifactFieldDefinition>;
  readonly sourceFloor: MarketingArtifactSourceFloor;
  readonly expectedStepDefinitionKeys: ReadonlyArray<string>;
  readonly requiredStepDefinitionKeys: ReadonlyArray<string>;
  readonly optionalStepDefinitionKeys: ReadonlyArray<string>;
}

export type MarketingArtifactDefinition =
  | MarketingStepArtifactDefinition
  | MarketingParentArtifactDefinition;

export interface MarketingArtifactExtensionDefinition {
  readonly key: string;
  readonly version: 1;
  readonly minimumRecords: 1;
  readonly maximumRecords: 64 | 128 | 256 | 500;
}

export interface MarketingStageSourceFloor {
  readonly policy: "each-required-child-meets-its-source-floor";
  readonly auditedSourceAssetCount: number;
}

export interface MarketingWorkflowStageDefinition {
  readonly key: string;
  readonly workflowKey: MarketingWorkflowKey;
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly definition: MarketingCanonicalDefinitionReference;
  readonly title: string;
  readonly order: number;
  readonly parentArtifactDefinitionKey: string;
  readonly sourceFloor: MarketingStageSourceFloor;
  readonly stepDefinitionKeys: ReadonlyArray<string>;
}

export interface MarketingWorkflowDefinition {
  readonly key: MarketingWorkflowKey;
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly definition: MarketingCanonicalDefinitionReference;
  readonly title: string;
  readonly description: string;
  readonly stages: ReadonlyArray<MarketingWorkflowStageDefinition>;
}

export type MarketingArtifactProjectionKind =
  | "narrative-brief"
  | "score-grid"
  | "metric-dashboard"
  | "comparison-matrix"
  | "relationship-canvas"
  | "sequenced-plan"
  | "card-portfolio";

export interface MarketingArtifactFamilyRegistration {
  readonly family: MarketingArtifactFamily;
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly schema: MarketingCanonicalSchemaReference;
  readonly renderer: MarketingRegisteredRendererReference;
  readonly payloadFormat:
    | "document-brief-v1"
    | "scorecard-v1"
    | "dashboard-v1"
    | "table-matrix-v1"
    | "canvas-v1"
    | "plan-v1"
    | "portfolio-v1";
  readonly projectionKind: MarketingArtifactProjectionKind;
}

export interface MarketingArtifactRendererRegistration {
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly renderer: MarketingRegisteredRendererReference;
  readonly family: MarketingArtifactFamily;
  readonly projectionKind: MarketingArtifactProjectionKind;
  readonly outputFormat: "marketing-artifact-view-v1";
}

export interface MarketingStageDecisionRuleRegistration {
  readonly key: "marketing/stage-decision";
  readonly version: 1;
  readonly completeness: "all-required-current-revisions-present";
  readonly readiness: "all-required-content-ready";
  readonly freshness: "all-required-current";
  readonly review: "all-required-accepted";
  readonly optionalPolicy: "missing-visible-present-must-pass";
}

const registryReference = (key: string): MarketingCanonicalSchemaReference => ({
  key: MarketingCanonicalRegistryKey.make(key),
  version: MarketingCanonicalVersion.make(MARKETING_WORKFLOW_CATALOG_VERSION),
});

const rendererReference = (family: MarketingArtifactFamily): MarketingRegisteredRendererReference =>
  registryReference(`marketing/renderer/${family}`);

const schemaReference = (family: MarketingArtifactFamily): MarketingCanonicalSchemaReference =>
  registryReference(`marketing/artifact/${family}`);

const projectionKindByFamily: Readonly<
  Record<MarketingArtifactFamily, MarketingArtifactProjectionKind>
> = deepFreeze({
  "document-brief": "narrative-brief",
  scorecard: "score-grid",
  dashboard: "metric-dashboard",
  "table-matrix": "comparison-matrix",
  canvas: "relationship-canvas",
  plan: "sequenced-plan",
  portfolio: "card-portfolio",
});

const familyRegistrations: ReadonlyArray<MarketingArtifactFamilyRegistration> = deepFreeze(
  marketingArtifactFamilies.map((family) => ({
    family,
    version: MARKETING_WORKFLOW_CATALOG_VERSION,
    schema: schemaReference(family),
    renderer: rendererReference(family),
    payloadFormat: `${family}-v1` as MarketingArtifactFamilyRegistration["payloadFormat"],
    projectionKind: projectionKindByFamily[family],
  })),
);

const rendererRegistrations: ReadonlyArray<MarketingArtifactRendererRegistration> = deepFreeze(
  familyRegistrations.map(({ family, renderer, projectionKind }) => ({
    version: MARKETING_WORKFLOW_CATALOG_VERSION,
    renderer,
    family,
    projectionKind,
    outputFormat: "marketing-artifact-view-v1",
  })),
);

const stageDecisionRuleRegistration: MarketingStageDecisionRuleRegistration = deepFreeze({
  key: "marketing/stage-decision",
  version: 1,
  completeness: "all-required-current-revisions-present",
  readiness: "all-required-content-ready",
  freshness: "all-required-current",
  review: "all-required-accepted",
  optionalPolicy: "missing-visible-present-must-pass",
});

const sourceFloorForProfile = (
  profileKey: string,
  family: MarketingArtifactFamily,
): MarketingArtifactSourceFloor => {
  const freshnessPolicy: MarketingArtifactSourceFloor["freshnessPolicy"] =
    family === "dashboard" ? "current-required" : "current-or-explicitly-stale";
  const supportingKinds: ReadonlyArray<MarketingSourceCapability> = [
    "previous-artifact",
    "manual-answer",
  ];
  return {
    key: `marketing/source-floor/${profileKey}`,
    profileVersion: 1,
    coveragePolicy: "distinct-canonical-source-revisions",
    minimumDistinctSourceRevisions: family === "dashboard" ? 2 : 1,
    minimumDirectEvidenceClaims: 1,
    minimumCorroboratedEvidenceClaims: family === "dashboard" ? 1 : 0,
    acceptedSourceKinds: ["workspace-document", ...supportingKinds],
    freshnessPolicy,
    sourceContentUse: "evidence-only",
    requirements: [
      {
        kind: "workspace-document",
        requirement: "required",
        minimumDistinctSourceRevisions: 1,
        freshnessPolicy,
      },
      ...supportingKinds.map((kind) => ({
        kind,
        requirement: "supporting" as const,
        minimumDistinctSourceRevisions: 0 as const,
        freshnessPolicy,
      })),
    ],
  };
};

const extensionForProfile = (
  profileKey: string,
  family: MarketingArtifactFamily,
): MarketingArtifactExtensionDefinition => ({
  key: `marketing/artifact-extension/${profileKey}`,
  version: 1,
  minimumRecords: 1,
  maximumRecords:
    family === "document-brief"
      ? 64
      : family === "scorecard"
        ? 128
        : family === "dashboard" || family === "canvas"
          ? 256
          : 500,
});

const parentSourceFloor = (profileKey: string): MarketingArtifactSourceFloor => ({
  key: `marketing/source-floor/${profileKey}`,
  profileVersion: 1,
  coveragePolicy: "distinct-canonical-source-revisions",
  minimumDistinctSourceRevisions: 0,
  minimumDirectEvidenceClaims: 0,
  minimumCorroboratedEvidenceClaims: 0,
  acceptedSourceKinds: ["previous-artifact"],
  freshnessPolicy: "current-or-explicitly-stale",
  sourceContentUse: "evidence-only",
  requirements: [
    {
      kind: "previous-artifact",
      requirement: "supporting",
      minimumDistinctSourceRevisions: 0,
      freshnessPolicy: "current-or-explicitly-stale",
    },
  ],
});

const stageKeyAliases: Readonly<Record<string, string>> = {
  plan_and_budget: "plan-budget",
  market_and_customer_evidence: "market_customer_evidence",
  positioning_and_product_strategy: "positioning_product_strategy",
  commercial_case_and_risk: "commercial_case_risk",
  demand_and_enablement: "demand_enablement",
  launch_execution_and_learning: "launch_execution",
};

const workflowKey = (value: "marketing_strategy" | "gtm"): MarketingWorkflowKey =>
  value === "marketing_strategy" ? "marketing-strategy" : value;

const stageKey = (value: string): string => stageKeyAliases[value] ?? value;

const labelFromFieldKey = (key: string): string => key.replaceAll("_", " ");

const confidenceValues = ["low", "medium", "high"] as const;
const assessmentValues = ["met", "at-risk", "not-met", "unknown"] as const;
const priorityValues = ["low", "medium", "high", "critical"] as const;
const maturityValues = ["absent", "emerging", "defined", "managed", "optimized"] as const;
const executionStatusValues = ["not-started", "in-progress", "blocked", "complete"] as const;
const riskValues = ["low", "medium", "high", "critical"] as const;

const enumValuesByProfileField: Readonly<Record<string, ReadonlyArray<string>>> = deepFreeze({
  "ms_marketing_diagnosis_scorecard/confidence": confidenceValues,
  "ms_marketing_diagnosis_scorecard/priority": priorityValues,
  "gtm_market_requirements_brief/priority": priorityValues,
  "gtm_commercial_case_risk_review/confidence": confidenceValues,
  "gtm_release_readiness_plan/current_state": maturityValues,
  "gtm_release_readiness_plan/target_state": maturityValues,
  "gtm_release_readiness_plan/status": executionStatusValues,
  "ms_1_alignment_1_1_balanced_scorecard_strategy_map/confidence": confidenceValues,
  "ms_1_alignment_1_2_core_values_worksheet/confidence": confidenceValues,
  "ms_1_alignment_1_3_vision_statement_worksheet/confidence": confidenceValues,
  "ms_2_analysis_2_1_key_marketing_metrics_dashboard/confidence": confidenceValues,
  "ms_2_analysis_2_2_brand_assessment_tool/status": assessmentValues,
  "ms_2_analysis_2_2_brand_assessment_tool/confidence": confidenceValues,
  "ms_2_analysis_2_3_market_segmentation_analysis_tool/priority": priorityValues,
  "ms_2_analysis_2_3_market_segmentation_analysis_tool/confidence": confidenceValues,
  "ms_2_analysis_2_6_marketing_skills_matrix/current_state": maturityValues,
  "ms_2_analysis_2_6_marketing_skills_matrix/required_state": maturityValues,
  "ms_2_analysis_2_5_world_class_marketing_organization_maturity_model/maturity_level":
    maturityValues,
  "ms_2_analysis_2_5_world_class_marketing_organization_maturity_model/priority": priorityValues,
  "ms_2_analysis_2_5_world_class_marketing_organization_maturity_model/confidence":
    confidenceValues,
  "ms_3_objectives_3_2_marketing_strategy_scorecard/status": assessmentValues,
  "ms_5_programmes_marketing_channel_ranking_tool/rank": [
    "primary",
    "secondary",
    "experimental",
    "deprioritized",
  ],
  "ms_5_programmes_marketing_campaign_planning_checklist/status": executionStatusValues,
  "new_folder_with_items_gap_analysis_tool_advanced/current_state": maturityValues,
  "new_folder_with_items_gap_analysis_tool_advanced/severity": riskValues,
  "new_folder_with_items_gap_analysis_tool_advanced/impact": riskValues,
  "1_2_market_research_playbook/confidence": confidenceValues,
  "1_3_market_requirements_document/priority": priorityValues,
  "1_5_market_segmentation_analysis_tool/priority": priorityValues,
  "1_5_market_segmentation_analysis_tool/confidence": confidenceValues,
  "1_6_product_profitability_analysis_tool_new/confidence": confidenceValues,
  "1_7_win_loss_analysis_tool/confidence": confidenceValues,
  "1_8_competitive_analysis_tool_updated/confidence": confidenceValues,
  "go_to_market_stage_2_2_2_product_features_prioritization_tool/priority": priorityValues,
  "go_to_market_stage_2_2_3_product_roadmap_template/status": executionStatusValues,
  "go_to_market_stage_2_2_4_bcg_matrix/quadrant": ["star", "question-mark", "cash-cow", "dog"],
  "go_to_market_stage_2_2_7_marketing_strategy_scorecard/confidence": confidenceValues,
  "3_1_product_development_prioritization_tool/priority": priorityValues,
  "3_3_break_even_analysis_tool/confidence": confidenceValues,
  "3_4_income_statement_worksheet/confidence": confidenceValues,
  "3_6_risk_assessment_template/likelihood": ["low", "medium", "high"],
  "3_6_risk_assessment_template/impact": riskValues,
  "3_6_risk_assessment_template/severity": riskValues,
  "4_1_product_gap_analysis_tool/current_state": maturityValues,
  "4_1_product_gap_analysis_tool/goal_state": maturityValues,
  "4_1_product_gap_analysis_tool/severity": riskValues,
  "4_1_product_gap_analysis_tool/launch_impact": ["none", "low", "medium", "high", "blocker"],
  "4_2_product_feature_competitive_analysis/assessment": [
    "advantage",
    "parity",
    "disadvantage",
    "unknown",
  ],
  "4_3_product_applications_worksheet/business_impact": riskValues,
  "4_3_product_applications_worksheet/readiness_dependency": [
    "not-required",
    "required",
    "blocking",
  ],
  "4_4_product_feature_release_schedule/priority": priorityValues,
  "4_4_product_feature_release_schedule/status": executionStatusValues,
  "4_5_project_status_report_template/status": executionStatusValues,
  "4_5_project_status_report_template/priority": priorityValues,
  "5_4_content_marketing_playbook/status": executionStatusValues,
  "5_6_lead_generation_playbook/confidence": confidenceValues,
  "5_7_dm_social_media_marketing_framework/readiness_requirement": [
    "required",
    "recommended",
    "not-required",
  ],
  "5_7_dm_social_media_marketing_framework/status": executionStatusValues,
  "5_7_dm_social_media_marketing_framework/source_validation": [
    "unverified",
    "partial",
    "verified",
    "conflicting",
  ],
  "5_8_dm_sales_enablement_plan_playbook/readiness": ["not-ready", "partial", "ready", "blocked"],
  "6_3_product_launch_checklist/status": executionStatusValues,
});

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Readonly<Record<string, unknown>>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

const valueDefinition = (
  profileKey: string,
  fieldKey: string,
  valueType: MarketingArtifactFieldValueType,
): MarketingArtifactFieldValueDefinition => {
  switch (valueType) {
    case "text":
      return { kind: "text", maximumLength: 4_000 };
    case "number":
      return { kind: "number", integer: false };
    case "money":
      return { kind: "money", currencyPolicy: "iso-4217" };
    case "percentage":
      return { kind: "percentage", scale: "0-to-100", minimum: 0, maximum: 100 };
    case "date":
      return { kind: "date", format: "iso-calendar-date" };
    case "duration":
      return { kind: "duration", minimum: 0, units: ["days", "weeks", "months", "quarters"] };
    case "enum": {
      const values = enumValuesByProfileField[`${profileKey}/${fieldKey}`];
      if (values === undefined || values.length === 0) {
        throw new Error(`Missing exact Marketing enum registration: ${profileKey}/${fieldKey}`);
      }
      return { kind: "enum", values };
    }
  }
};

const parseFields = (
  profileKey: string,
  specification: string,
): ReadonlyArray<MarketingArtifactFieldDefinition> =>
  specification.split(",").map((entry) => {
    const [key, valueType, ...extra] = entry.split(":");
    if (
      key === undefined ||
      key.length === 0 ||
      valueType === undefined ||
      extra.length > 0 ||
      !(["text", "number", "money", "percentage", "enum", "date", "duration"] as const).includes(
        valueType as MarketingArtifactFieldValueType,
      )
    ) {
      throw new Error(`Invalid Marketing artifact field specification: ${entry}`);
    }
    return {
      key,
      label: labelFromFieldKey(key),
      value: valueDefinition(profileKey, key, valueType as MarketingArtifactFieldValueType),
      required: true,
    };
  });

const step = (
  workflow: "marketing_strategy" | "gtm",
  rawStageKey: string,
  key: string,
  title: string,
  auditedSourceLocator: string,
  rawFamily:
    | "document_brief"
    | "scorecard"
    | "dashboard"
    | "table_matrix"
    | "canvas"
    | "plan"
    | "portfolio",
  parentArtifactDefinitionKey: string,
  requirement: MarketingStepRequirement,
  order: number,
  fields: string,
): MarketingStepArtifactDefinition => {
  const family = rawFamily.replaceAll("_", "-") as MarketingArtifactFamily;
  return {
    kind: "step",
    key,
    version: MARKETING_WORKFLOW_CATALOG_VERSION,
    definition: registryReference(`marketing/artifact/step/${key}`),
    workflowKey: workflowKey(workflow),
    stageKey: stageKey(rawStageKey),
    parentArtifactDefinitionKey,
    title,
    family,
    schema: schemaReference(family),
    renderer: rendererReference(family),
    extension: extensionForProfile(key, family),
    requirement,
    order,
    fields: parseFields(key, fields),
    sourceFloor: sourceFloorForProfile(key, family),
    auditedSourceLocator,
  };
};

const marketingStepArtifactDefinitions: ReadonlyArray<MarketingStepArtifactDefinition> = deepFreeze(
  [
    step(
      "marketing_strategy",
      "alignment",
      "ms_1_alignment_1_1_balanced_scorecard_strategy_map",
      "Business strategy map",
      "Marketing Strategy/MS/1. Alignment /1.1 balanced_scorecard_strategy_map.xlsx",
      "canvas",
      "ms_marketing_alignment_brief",
      "required",
      0,
      "perspective:text,objective:text,measure:text,target:number,initiative:text,evidence:text,confidence:enum",
    ),
    step(
      "marketing_strategy",
      "alignment",
      "ms_1_alignment_1_2_core_values_worksheet",
      "Values evidence set",
      "Marketing Strategy/MS/1. Alignment /1.2. core_values_worksheet.docx",
      "portfolio",
      "ms_marketing_alignment_brief",
      "required",
      1,
      "value:text,meaning:text,expected_behaviour:text,evidence:text,confidence:enum,implication:text",
    ),
    step(
      "marketing_strategy",
      "alignment",
      "ms_1_alignment_1_3_vision_statement_worksheet",
      "Vision and horizon brief",
      "Marketing Strategy/MS/1. Alignment /1.3 vision_statement_worksheet.docx",
      "document_brief",
      "ms_marketing_alignment_brief",
      "required",
      2,
      "vision:text,horizon:text,strategic_implications:text,evidence:text,confidence:enum,open_question:text",
    ),
    step(
      "marketing_strategy",
      "alignment",
      "ms_1_alignment_1_4_marketing_business_alignment_tool",
      "Business-to-marketing alignment review",
      "Marketing Strategy/MS/1. Alignment /1.4 marketing_business_alignment_tool.xlsx",
      "scorecard",
      "ms_marketing_alignment_brief",
      "required",
      3,
      "business_objective:text,marketing_contribution:text,score:number,evidence:text,gap:text,next_question:text",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_1_key_marketing_metrics_dashboard",
      "Marketing baseline dashboard",
      "Marketing Strategy/MS/2. Analysis/2.1 key_marketing_metrics_dashboard.xlsx",
      "dashboard",
      "ms_marketing_diagnosis_scorecard",
      "required",
      0,
      "metric:text,baseline:number,target:number,period:text,source_system:text,owner:text,gap:text,confidence:enum",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_2_brand_assessment_tool",
      "Brand readiness assessment",
      "Marketing Strategy/MS/2. Analysis/2.2 brand_assessment_tool.xlsx",
      "scorecard",
      "ms_marketing_diagnosis_scorecard",
      "required",
      1,
      "requirement:text,status:enum,evidence:text,gap:text,next_action:text,confidence:enum",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_3_market_segmentation_analysis_tool",
      "Segment attractiveness and priority matrix",
      "Marketing Strategy/MS/2. Analysis/2.3 market_segmentation_analysis_tool.xlsx",
      "table_matrix",
      "ms_marketing_diagnosis_scorecard",
      "required",
      2,
      "segment:text,attractiveness:text,fit:text,economics:text,priority:enum,evidence:text,confidence:enum",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_4_competitive_analysis_toolxlsx",
      "Competitive position matrix",
      "Marketing Strategy/MS/2. Analysis/2.4 competitive_analysis_toolxlsx.xlsx",
      "table_matrix",
      "ms_marketing_diagnosis_scorecard",
      "required",
      3,
      "competitor_or_alternative:text,position:text,claim:text,proof:text,differentiation:text,risk:text,source:text",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_6_marketing_skills_matrix",
      "Capability and ownership gap scorecard",
      "Marketing Strategy/MS/2. Analysis/2.6 marketing_skills_matrix.xlsx",
      "scorecard",
      "ms_marketing_diagnosis_scorecard",
      "required",
      4,
      "capability:text,current_state:enum,required_state:enum,owner:text,capacity:text,gap:text,next_action:text",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_5_world_class_marketing_organization_maturity_model",
      "Marketing maturity assessment",
      "Marketing Strategy/2.5 world_class_marketing_organization_maturity_model.pdf",
      "scorecard",
      "ms_marketing_diagnosis_scorecard",
      "required",
      5,
      "dimension:text,maturity_level:enum,evidence:text,gap:text,priority:enum,next_action:text,confidence:enum",
    ),
    step(
      "marketing_strategy",
      "analysis",
      "ms_2_analysis_2_7_demand_generation_roles_matrix",
      "Demand role and accountability matrix",
      "Marketing Strategy/2.7 demand_generation_roles_matrix.pdf",
      "table_matrix",
      "ms_marketing_diagnosis_scorecard",
      "required",
      6,
      "motion:text,role:text,responsibility:text,owner:text,coverage:text,gap:text,escalation:text",
    ),
    step(
      "marketing_strategy",
      "objectives",
      "ms_3_objectives_3_1_marketing_funnel_calculator",
      "Funnel model and conversion assumptions",
      "Marketing Strategy/MS/3. Objectives/3.1 marketing_funnel_calculator.xlsx",
      "dashboard",
      "ms_objectives_kpi_plan",
      "required",
      0,
      "stage:text,definition:text,baseline:number,target:number,conversion_rate:percentage,assumption:text,source:text,owner:text",
    ),
    step(
      "marketing_strategy",
      "objectives",
      "ms_3_objectives_3_2_marketing_strategy_scorecard",
      "Objective and KPI scorecard",
      "Marketing Strategy/MS/3. Objectives/3.2 marketing_strategy_scorecard.xlsx",
      "scorecard",
      "ms_objectives_kpi_plan",
      "required",
      1,
      "objective:text,metric:text,baseline:number,target:number,weight:percentage,status:enum,evidence:text,decision_rule:text",
    ),
    step(
      "marketing_strategy",
      "objectives",
      "new_folder_with_items_business_strategy_metrics_dashboard",
      "Business outcome metric bridge",
      "Marketing Strategy/New Folder With Items/business_strategy_metrics_dashboard.xlsx",
      "dashboard",
      "ms_objectives_kpi_plan",
      "required",
      2,
      "business_metric:text,marketing_contribution:text,baseline:number,target:number,source:text,cadence:text,owner:text",
    ),
    step(
      "marketing_strategy",
      "objectives",
      "new_folder_with_items_brand_strategy_scorecard",
      "Brand objective scorecard",
      "Marketing Strategy/New Folder With Items/brand_strategy_scorecard.xlsx",
      "scorecard",
      "ms_objectives_kpi_plan",
      "required",
      3,
      "brand_objective:text,metric:text,baseline:number,target:number,evidence:text,cadence:text,owner:text,gap:text",
    ),
    step(
      "marketing_strategy",
      "strategy",
      "ms_4_strategy_4_1_customer_profile_template",
      "ICP and buying-group profile set",
      "Marketing Strategy/MS/4. Strategy/4.1 customer_profile_template.xlsx",
      "portfolio",
      "ms_marketing_strategy_canvas",
      "required",
      0,
      "segment:text,firmographics:text,jobs:text,pains:text,triggers:text,buyer_roles:text,fit:text,evidence:text",
    ),
    step(
      "marketing_strategy",
      "strategy",
      "ms_4_strategy_4_2_positioning_statement_worksheet",
      "Positioning and proof canvas",
      "Marketing Strategy/MS/4. Strategy/4.2 positioning_statement_worksheet.docx",
      "canvas",
      "ms_marketing_strategy_canvas",
      "required",
      1,
      "target:text,need:text,category:text,promise:text,alternatives:text,differentiation:text,proof:text,claim_risk:text",
    ),
    step(
      "marketing_strategy",
      "strategy",
      "ms_4_strategy_4_3_buying_process_stage_template",
      "Buying process map",
      "Marketing Strategy/MS/4. Strategy/4.3 buying_process_stage_template.xlsx",
      "plan",
      "ms_marketing_strategy_canvas",
      "required",
      2,
      "stage:text,buyer_question:text,behaviour:text,proof_needed:text,friction:text,owner:text,next_transition:text",
    ),
    step(
      "marketing_strategy",
      "strategy",
      "ms_4_strategy_4_4_pricing_strategy_worksheet",
      "Pricing strategy matrix",
      "Marketing Strategy/MS/4. Strategy/4.4 pricing_strategy_worksheet.docx",
      "table_matrix",
      "ms_marketing_strategy_canvas",
      "required",
      3,
      "objective:text,model:text,value_metric:text,anchor:text,constraint:text,assumption:text,evidence:text,validation:text",
    ),
    step(
      "marketing_strategy",
      "strategy",
      "ms_4_strategy_4_5_customer_journey_map",
      "Customer journey and intervention map",
      "Marketing Strategy/MS/4. Strategy/4.5 customer_journey_map.pptx",
      "plan",
      "ms_marketing_strategy_canvas",
      "required",
      4,
      "stage:text,audience:text,touchpoint:text,behaviour:text,friction:text,opportunity:text,owner:text,measure:text",
    ),
    step(
      "marketing_strategy",
      "programmes",
      "ms_5_programmes_marketing_channel_ranking_tool",
      "Channel ranking and role matrix",
      "Marketing Strategy/MS/5. Programmes/marketing_channel_ranking_tool.xlsx",
      "table_matrix",
      "ms_programme_channel_portfolio",
      "required",
      0,
      "channel:text,rank:enum,role:text,audience_fit:text,effort:text,constraint:text,metric:text,evidence:text",
    ),
    step(
      "marketing_strategy",
      "programmes",
      "ms_5_programmes_message_mapping_tool",
      "Audience message map",
      "Marketing Strategy/MS/5. Programmes/message_mapping_tool.xlsx",
      "table_matrix",
      "ms_programme_channel_portfolio",
      "required",
      1,
      "audience:text,problem:text,message:text,proof:text,objection:text,channel:text,call_to_action:text",
    ),
    step(
      "marketing_strategy",
      "programmes",
      "ms_5_programmes_marketing_campaign_planning_checklist",
      "Campaign readiness and execution plan",
      "Marketing Strategy/MS/5. Programmes/marketing_campaign_planning_checklist.xlsx",
      "plan",
      "ms_programme_channel_portfolio",
      "required",
      2,
      "campaign:text,objective:text,audience:text,offer:text,sequence:text,owner:text,dependency:text,status:enum,metric:text",
    ),
    step(
      "marketing_strategy",
      "programmes",
      "1_5_high_performance_abm_best_practices_guide",
      "ABM applicability and requirements brief",
      "Marketing Strategy/1.5 high_performance_abm_best_practices_guide.pdf",
      "document_brief",
      "ms_programme_channel_portfolio",
      "required",
      3,
      "applicability:text,target_account_criteria:text,buying_group:text,proof_needed:text,requirement:text,risk:text",
    ),
    step(
      "marketing_strategy",
      "plan_and_budget",
      "ms_6_plan_budget_6_1_marketing_budget_template",
      "Budget and resource allocation matrix",
      "Marketing Strategy/MS/6. Plan & Budget/6.1 marketing_budget_template.xlsx",
      "table_matrix",
      "ms_operating_plan_budget",
      "required",
      0,
      "category:text,planned_amount:money,timing:text,owner:text,dependency:text,assumption:text,variance_rule:text",
    ),
    step(
      "marketing_strategy",
      "plan_and_budget",
      "new_folder_with_items_crm_program_metrics_dashboard",
      "Programme measurement dashboard",
      "Marketing Strategy/New Folder With Items/crm_program_metrics_dashboard.xlsx",
      "dashboard",
      "ms_operating_plan_budget",
      "required",
      1,
      "programme:text,metric:text,definition:text,baseline:number,target:number,source:text,cadence:text,owner:text,decision_use:text",
    ),
    step(
      "marketing_strategy",
      "plan_and_budget",
      "new_folder_with_items_gap_analysis_tool_advanced",
      "Operating gap and dependency scorecard",
      "Marketing Strategy/New Folder With Items/gap_analysis_tool_advanced.xlsx",
      "scorecard",
      "ms_operating_plan_budget",
      "required",
      2,
      "area:text,current_state:enum,target_state:text,severity:enum,impact:enum,owner:text,dependency:text,next_action:text",
    ),
    step(
      "marketing_strategy",
      "plan_and_budget",
      "marketing_strategy_playbook",
      "Operating cadence and governance brief",
      "Marketing Strategy/marketing_strategy_playbook.pdf",
      "document_brief",
      "ms_operating_plan_budget",
      "required",
      3,
      "operating_principle:text,cadence:text,owner:text,decision_gate:text,review_input:text,escalation:text,learning_loop:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_2_market_research_playbook",
      "Market evidence brief",
      "Go To Market/Stage 1/1.2 market_research_playbook.pdf",
      "document_brief",
      "gtm_market_requirements_brief",
      "required",
      0,
      "insight:text,source:text,implication:text,confidence:enum,evidence_gap:text,next_question:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_3_market_requirements_document",
      "Market requirements set",
      "Go To Market/Stage 1/1.3 market_requirements_document.docx",
      "document_brief",
      "gtm_market_requirements_brief",
      "required",
      1,
      "requirement:text,rationale:text,priority:enum,source:text,constraint:text,downstream_implication:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_4_buyer_persona_template",
      "Buyer persona set",
      "Go To Market/Stage 1/1.4 buyer_persona_template.xlsx",
      "portfolio",
      "gtm_market_requirements_brief",
      "required",
      2,
      "persona:text,jobs:text,pains:text,triggers:text,objections:text,proof_needs:text,evidence:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_5_market_segmentation_analysis_tool",
      "Target segment matrix",
      "Go To Market/Stage 1/1.5 market_segmentation_analysis_tool.xlsx",
      "table_matrix",
      "gtm_market_requirements_brief",
      "required",
      3,
      "segment:text,need:text,fit:text,attractiveness:text,priority:enum,evidence:text,confidence:enum",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_6_product_profitability_analysis_tool_new",
      "Profitability signal scorecard",
      "Go To Market/Stage 1/1.6 product_profitability_analysis_tool_new.xlsx",
      "scorecard",
      "gtm_market_requirements_brief",
      "required",
      4,
      "signal:text,basis:text,margin_or_return:percentage,implication:text,confidence:enum,validation_need:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_7_win_loss_analysis_tool",
      "Win/loss insight matrix",
      "Go To Market/Stage 1/1.7 win_loss_analysis_tool.xlsx",
      "table_matrix",
      "gtm_market_requirements_brief",
      "required",
      5,
      "signal:text,outcome:text,reason:text,source:text,implication:text,confidence:enum,next_test:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_8_competitive_analysis_tool_updated",
      "Competitive landscape matrix",
      "Go To Market/Stage 1/1.8 competitive_analysis_tool_updated.xlsx",
      "table_matrix",
      "gtm_market_requirements_brief",
      "required",
      6,
      "competitor:text,position:text,strength:text,weakness:text,implication:text,evidence:text,confidence:enum",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_9_product_development_charter",
      "Product scope and constraint brief",
      "Go To Market/Stage 1/1.9 product_development_charter.docx",
      "document_brief",
      "gtm_market_requirements_brief",
      "required",
      7,
      "scope_item:text,constraint:text,owner:text,dependency:text,timing:text,launch_implication:text",
    ),
    step(
      "gtm",
      "market_and_customer_evidence",
      "1_1_customer_journey_map",
      "Customer journey evidence map",
      "Go To Market/Stage 1/1.1 customer_journey_map.key",
      "plan",
      "gtm_market_requirements_brief",
      "required",
      8,
      "stage:text,behaviour:text,friction:text,opportunity:text,evidence:text,owner:text,downstream_action:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_1_positioning_statement_worksheet",
      "Positioning and product promise canvas",
      "Go To Market/Stage 2 /2.1. positioning_statement_worksheet.docx",
      "canvas",
      "gtm_positioning_product_strategy_canvas",
      "required",
      0,
      "target:text,need:text,category:text,promise:text,alternative:text,differentiation:text,proof:text,claim_risk:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_2_product_features_prioritization_tool",
      "Launch feature priority matrix",
      "Go To Market/Stage 2 /2.2. product_features_prioritization_tool.xlsx",
      "table_matrix",
      "gtm_positioning_product_strategy_canvas",
      "required",
      1,
      "feature:text,criterion:text,score:number,priority:enum,launch_requirement:text,owner:text,evidence:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_3_product_roadmap_template",
      "Product roadmap and dependency plan",
      "Go To Market/Stage 2 /2.3. product_roadmap_template.xlsx",
      "plan",
      "gtm_positioning_product_strategy_canvas",
      "required",
      2,
      "phase:text,item:text,outcome:text,timing:text,owner:text,dependency:text,status:enum,decision_gate:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_4_bcg_matrix",
      "Portfolio position canvas",
      "Go To Market/Stage 2 /2.4 BCG Matrix.pptx",
      "canvas",
      "gtm_positioning_product_strategy_canvas",
      "optional",
      3,
      "product_or_offer:text,market_growth:percentage,relative_position:percentage,quadrant:enum,implication:text,evidence:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_5_pricing_strategy_worksheet",
      "Pricing strategy matrix",
      "Go To Market/Stage 2 /2.5. pricing_strategy_worksheet.docx",
      "table_matrix",
      "gtm_positioning_product_strategy_canvas",
      "required",
      4,
      "objective:text,model:text,value_metric:text,anchor:text,constraint:text,assumption:text,evidence:text,validation:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_6_build_vs_buy_decision_matrix",
      "Build/buy/partner decision matrix",
      "Go To Market/Stage 2 /2.6. build_vs_buy_decision_matrix.xlsx",
      "table_matrix",
      "gtm_positioning_product_strategy_canvas",
      "required",
      5,
      "option:text,criterion:text,score:number,constraint:text,recommendation:text,rationale:text,owner:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_7_marketing_strategy_scorecard",
      "Product strategy readiness scorecard",
      "Go To Market/Stage 2 /2.7. marketing_strategy_scorecard.xlsx",
      "scorecard",
      "gtm_positioning_product_strategy_canvas",
      "optional",
      6,
      "dimension:text,score:number,evidence:text,gap:text,risk:text,next_action:text,confidence:enum",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_8_product_business_case",
      "Product business-case brief",
      "Go To Market/Stage 2 /2.8. product_business_case.pptx",
      "document_brief",
      "gtm_positioning_product_strategy_canvas",
      "required",
      7,
      "investment:money,return:text,timing:text,assumption:text,risk:text,evidence:text,recommendation:text",
    ),
    step(
      "gtm",
      "positioning_and_product_strategy",
      "go_to_market_stage_2_2_8_business_case",
      "Reconciled business-case evidence brief",
      "Go To Market/Stage 2 /2.8 Business Case.pptx",
      "document_brief",
      "gtm_positioning_product_strategy_canvas",
      "required",
      8,
      "variant:text,agreement:text,conflict:text,investment:money,return:text,assumption:text,risk:text,resolution:text",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_1_product_development_prioritization_tool",
      "Investment priority matrix",
      "Go To Market/Stage 3 /3.1 product_development_prioritization_tool.xlsx",
      "table_matrix",
      "gtm_commercial_case_risk_review",
      "required",
      0,
      "item:text,criterion:text,score:number,priority:enum,dependency:text,owner:text,recommendation:text",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_2_product_development_budget",
      "Product investment budget",
      "Go To Market/Stage 3 /3.2 product_development_budget.xlsx",
      "table_matrix",
      "gtm_commercial_case_risk_review",
      "required",
      1,
      "category:text,amount:money,timing:text,owner:text,evidence_status:text,dependency:text,variance_rule:text",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_3_break_even_analysis_tool",
      "Break-even and payback dashboard",
      "Go To Market/Stage 3 /3.3 break_even_analysis_tool.xlsx",
      "dashboard",
      "gtm_commercial_case_risk_review",
      "required",
      2,
      "unit_economics:text,fixed_cost:money,variable_cost:money,break_even_point:number,payback:number,confidence:enum",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_4_income_statement_worksheet",
      "Income assumption matrix",
      "Go To Market/Stage 3 /3.4 income_statement_worksheet.xlsx",
      "table_matrix",
      "gtm_commercial_case_risk_review",
      "required",
      3,
      "assumption:text,value:text,period:text,basis:text,confidence:enum,validation_need:text",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_5_risk_analysis_fishbone_tool",
      "Risk cause-and-effect canvas",
      "Go To Market/Stage 3 /3.5 risk_analysis_fishbone_tool.pptx",
      "canvas",
      "gtm_commercial_case_risk_review",
      "required",
      4,
      "category:text,cause:text,effect:text,evidence:text,owner:text,intervention:text",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_6_risk_assessment_template",
      "Prioritized risk scorecard",
      "Go To Market/Stage 3 /3.6 risk_assessment_template.xlsx",
      "scorecard",
      "gtm_commercial_case_risk_review",
      "required",
      5,
      "risk:text,likelihood:enum,impact:enum,severity:enum,trigger:text,owner:text,evidence:text",
    ),
    step(
      "gtm",
      "commercial_case_and_risk",
      "3_7_risk_management_plan",
      "Risk mitigation plan",
      "Go To Market/Stage 3 /3.7 risk_management_plan.docx",
      "plan",
      "gtm_commercial_case_risk_review",
      "required",
      6,
      "risk:text,mitigation:text,owner:text,due_date:date,residual_risk:text,next_action:text,review_cadence:text",
    ),
    step(
      "gtm",
      "release_readiness",
      "4_1_product_gap_analysis_tool",
      "Product gap scorecard",
      "Go To Market/Stage 4 /4.1 product_gap_analysis_tool.xlsx",
      "scorecard",
      "gtm_release_readiness_plan",
      "required",
      0,
      "area:text,target_item:text,current_state:enum,goal_state:enum,severity:enum,launch_impact:enum,action:text",
    ),
    step(
      "gtm",
      "release_readiness",
      "4_2_product_feature_competitive_analysis",
      "Competitive feature readiness matrix",
      "Go To Market/Stage 4 /4.2 product_feature_competitive_analysis.xlsx",
      "table_matrix",
      "gtm_release_readiness_plan",
      "required",
      1,
      "category:text,feature:text,own_state:text,competitor_reference:text,assessment:enum,launch_implication:text",
    ),
    step(
      "gtm",
      "release_readiness",
      "4_3_product_applications_worksheet",
      "Product application portfolio",
      "Go To Market/Stage 4 /4.3 product_applications_worksheet.xlsx",
      "portfolio",
      "gtm_release_readiness_plan",
      "required",
      2,
      "application:text,user:text,use_case:text,business_impact:enum,value_proposition:text,readiness_dependency:enum",
    ),
    step(
      "gtm",
      "release_readiness",
      "4_4_product_feature_release_schedule",
      "Release schedule and dependency plan",
      "Go To Market/Stage 4 /4.4 product_feature_release_schedule.xlsx",
      "plan",
      "gtm_release_readiness_plan",
      "required",
      3,
      "release:text,customer_requirement:text,feature:text,priority:enum,target_date:date,dependency:text,owner:text,status:enum",
    ),
    step(
      "gtm",
      "release_readiness",
      "4_5_project_status_report_template",
      "Launch project status dashboard",
      "Go To Market/Stage 4 /4.5 project_status_report_template.xlsx",
      "dashboard",
      "gtm_release_readiness_plan",
      "required",
      4,
      "summary:text,vital_sign:text,status:enum,priority:enum,owner:text,risk:text,issue:text,cost_schedule_health:text",
    ),
    step(
      "gtm",
      "release_readiness",
      "4_6_dm_project_management_playbook",
      "Launch management-control brief",
      "Go To Market/Stage 4 /4.6 dm_project_management_playbook.pdf",
      "document_brief",
      "gtm_release_readiness_plan",
      "required",
      5,
      "control:text,cadence:text,owner:text,decision_gate:text,escalation_path:text,evidence_gap:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_1_buying_process_stage_template",
      "Buying process and proof plan",
      "Go To Market/Stage 5/5.1 buying_process_stage_template.xlsx",
      "plan",
      "gtm_demand_enablement_plan",
      "required",
      0,
      "stage:text,buyer_question:text,proof_needed:text,friction:text,owner:text,transition:text,metric:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_2_unique_selling_proposition_worksheet",
      "Differentiated claim canvas",
      "Go To Market/Stage 5/5.2 unique_selling_proposition_worksheet.docx",
      "canvas",
      "gtm_demand_enablement_plan",
      "required",
      1,
      "audience:text,claim:text,proof:text,alternative:text,differentiation:text,risk:text,validation:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_3_message_mapping_tool",
      "Audience message matrix",
      "Go To Market/Stage 5/5.3 message_mapping_tool.xlsx",
      "table_matrix",
      "gtm_demand_enablement_plan",
      "required",
      2,
      "audience:text,problem:text,message:text,proof:text,objection:text,channel:text,call_to_action:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_4_content_marketing_playbook",
      "Content demand plan",
      "Go To Market/Stage 5/5.4 content_marketing_playbook.pdf",
      "plan",
      "gtm_demand_enablement_plan",
      "required",
      3,
      "asset:text,purpose:text,buyer_stage:text,audience:text,owner:text,status:enum,distribution:text,metric:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_6_lead_generation_playbook",
      "Lead-generation motion plan",
      "Go To Market/Stage 5/5.6 Lead_generation_playbook.pdf",
      "plan",
      "gtm_demand_enablement_plan",
      "required",
      4,
      "motion:text,target:number,offer:text,sequence:text,owner:text,metric:text,assumption:text,confidence:enum",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_7_dm_public_relations_plan_playbook",
      "PR launch-support plan",
      "Go To Market/Stage 5/5.7 dm_public_relations_plan_playbook.pdf",
      "plan",
      "gtm_demand_enablement_plan",
      "required",
      5,
      "objective:text,angle:text,audience:text,asset:text,owner:text,timing:text,metric:text,risk:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_7_dm_social_media_marketing_framework",
      "Social readiness assessment",
      "Go To Market/Stage 5/5.7 dm_social_media_marketing_framework.pdf",
      "scorecard",
      "gtm_demand_enablement_plan",
      "required",
      6,
      "readiness_requirement:enum,status:enum,source_validation:enum,gap:text,risk:text,next_action:text",
    ),
    step(
      "gtm",
      "demand_and_enablement",
      "5_8_dm_sales_enablement_plan_playbook",
      "Sales enablement plan",
      "Go To Market/Stage 5/5.8 dm_sales_enablement_plan_playbook.pdf",
      "plan",
      "gtm_demand_enablement_plan",
      "required",
      7,
      "asset:text,seller_use:text,buyer_objection:text,proof:text,owner:text,dependency:text,readiness:enum",
    ),
    step(
      "gtm",
      "launch_execution_and_learning",
      "6_1_product_launch_plan_template",
      "Launch strategy and milestone plan",
      "Go To Market/Stage 6 /6.1 product_launch_plan_template.docx",
      "plan",
      "gtm_launch_execution_plan",
      "required",
      0,
      "objective:text,audience:text,phase:text,milestone:text,owner:text,date:date,dependency:text,decision_gate:text",
    ),
    step(
      "gtm",
      "launch_execution_and_learning",
      "6_2_product_launch_team_charter",
      "Launch team and decision-rights brief",
      "Go To Market/Stage 6 /6.2 product_launch_team_charter.docx",
      "document_brief",
      "gtm_launch_execution_plan",
      "required",
      1,
      "department:text,role:text,responsibility:text,decision_right:text,owner:text,escalation_path:text",
    ),
    step(
      "gtm",
      "launch_execution_and_learning",
      "6_3_product_launch_checklist",
      "Launch checklist and Gantt sequence",
      "Go To Market/Stage 6 /6.3 product_launch_checklist.xlsx",
      "plan",
      "gtm_launch_execution_plan",
      "required",
      2,
      "stage:text,department:text,task:text,owner:text,start:date,duration:duration,end:date,status:enum,dependency:text",
    ),
    step(
      "gtm",
      "launch_execution_and_learning",
      "6_4_customer_engagement_plan_playbook",
      "Customer engagement plan",
      "Go To Market/Stage 6 /6.4 customer_engagement_plan_playbook.pdf",
      "plan",
      "gtm_launch_execution_plan",
      "required",
      3,
      "stage:text,audience:text,touchpoint:text,engagement_goal:text,owner:text,measurement_signal:text",
    ),
  ],
);

interface ParentSeed {
  readonly workflowKey: MarketingWorkflowKey;
  readonly stageKey: string;
  readonly key: string;
  readonly title: string;
  readonly family: MarketingArtifactFamily;
  readonly fields: string;
}

const parentSeeds: ReadonlyArray<ParentSeed> = [
  {
    workflowKey: "marketing-strategy",
    stageKey: "alignment",
    key: "ms_marketing_alignment_brief",
    title: "Marketing Alignment Brief",
    family: "document-brief",
    fields:
      "business_objective:text,horizon:text,marketing_role:text,constraints:text,decision:text",
  },
  {
    workflowKey: "marketing-strategy",
    stageKey: "analysis",
    key: "ms_marketing_diagnosis_scorecard",
    title: "Marketing Diagnosis Scorecard",
    family: "scorecard",
    fields:
      "dimension:text,finding:text,evidence:text,confidence:enum,priority:enum,next_action:text",
  },
  {
    workflowKey: "marketing-strategy",
    stageKey: "objectives",
    key: "ms_objectives_kpi_plan",
    title: "Objectives And KPI Plan",
    family: "dashboard",
    fields:
      "objective:text,metric:text,baseline:number,target:number,owner:text,cadence:text,decision_rule:text",
  },
  {
    workflowKey: "marketing-strategy",
    stageKey: "strategy",
    key: "ms_marketing_strategy_canvas",
    title: "Marketing Strategy Canvas",
    family: "canvas",
    fields: "target:text,need:text,promise:text,differentiation:text,proof:text,tradeoff:text",
  },
  {
    workflowKey: "marketing-strategy",
    stageKey: "programmes",
    key: "ms_programme_channel_portfolio",
    title: "Programme And Channel Portfolio",
    family: "portfolio",
    fields:
      "programme:text,objective:text,audience:text,channel:text,owner:text,sequence:text,metric:text",
  },
  {
    workflowKey: "marketing-strategy",
    stageKey: "plan-budget",
    key: "ms_operating_plan_budget",
    title: "Operating Plan And Budget",
    family: "plan",
    fields:
      "action:text,owner:text,timing:text,budget:money,dependency:text,metric:text,decision_gate:text",
  },
  {
    workflowKey: "gtm",
    stageKey: "market_customer_evidence",
    key: "gtm_market_requirements_brief",
    title: "Market Requirements Brief",
    family: "document-brief",
    fields:
      "requirement:text,rationale:text,priority:enum,evidence:text,constraint:text,implication:text",
  },
  {
    workflowKey: "gtm",
    stageKey: "positioning_product_strategy",
    key: "gtm_positioning_product_strategy_canvas",
    title: "Positioning And Product Strategy Canvas",
    family: "canvas",
    fields:
      "target:text,need:text,promise:text,differentiation:text,proof:text,pricing:text,roadmap:text",
  },
  {
    workflowKey: "gtm",
    stageKey: "commercial_case_risk",
    key: "gtm_commercial_case_risk_review",
    title: "Commercial Case And Risk Review",
    family: "scorecard",
    fields: "assumption:text,value:text,confidence:enum,risk:text,mitigation:text,decision:text",
  },
  {
    workflowKey: "gtm",
    stageKey: "release_readiness",
    key: "gtm_release_readiness_plan",
    title: "Release Readiness Plan",
    family: "plan",
    fields:
      "item:text,current_state:enum,target_state:enum,owner:text,date:date,dependency:text,status:enum",
  },
  {
    workflowKey: "gtm",
    stageKey: "demand_enablement",
    key: "gtm_demand_enablement_plan",
    title: "Demand And Enablement Plan",
    family: "plan",
    fields: "motion:text,audience:text,offer:text,message:text,channel:text,owner:text,metric:text",
  },
  {
    workflowKey: "gtm",
    stageKey: "launch_execution",
    key: "gtm_launch_execution_plan",
    title: "Launch Execution Plan",
    family: "plan",
    fields:
      "phase:text,milestone:text,owner:text,date:date,dependency:text,decision_gate:text,learning_signal:text",
  },
];

const stepsByParentKey = Map.groupBy(
  marketingStepArtifactDefinitions,
  ({ parentArtifactDefinitionKey }) => parentArtifactDefinitionKey,
);

const marketingParentArtifactDefinitions: ReadonlyArray<MarketingParentArtifactDefinition> =
  deepFreeze(
    parentSeeds.map((seed) => {
      const children = [...(stepsByParentKey.get(seed.key) ?? [])].toSorted(
        (left, right) => left.order - right.order,
      );
      return {
        kind: "parent" as const,
        key: seed.key,
        version: MARKETING_WORKFLOW_CATALOG_VERSION,
        definition: registryReference(`marketing/artifact/parent/${seed.key}`),
        workflowKey: seed.workflowKey,
        stageKey: seed.stageKey,
        title: seed.title,
        family: seed.family,
        schema: schemaReference(seed.family),
        renderer: rendererReference(seed.family),
        extension: extensionForProfile(seed.key, seed.family),
        fields: parseFields(seed.key, seed.fields),
        sourceFloor: parentSourceFloor(seed.key),
        expectedStepDefinitionKeys: children.map(({ key }) => key),
        requiredStepDefinitionKeys: children
          .filter(({ requirement }) => requirement === "required")
          .map(({ key }) => key),
        optionalStepDefinitionKeys: children
          .filter(({ requirement }) => requirement === "optional")
          .map(({ key }) => key),
      };
    }),
  );

interface StageSeed {
  readonly workflowKey: MarketingWorkflowKey;
  readonly key: string;
  readonly title: string;
  readonly order: number;
  readonly parentArtifactDefinitionKey: string;
  readonly auditedSourceAssetCount: number;
}

const stageSeeds: ReadonlyArray<StageSeed> = [
  {
    workflowKey: "marketing-strategy",
    key: "alignment",
    title: "Alignment",
    order: 0,
    parentArtifactDefinitionKey: "ms_marketing_alignment_brief",
    auditedSourceAssetCount: 4,
  },
  {
    workflowKey: "marketing-strategy",
    key: "analysis",
    title: "Analysis",
    order: 1,
    parentArtifactDefinitionKey: "ms_marketing_diagnosis_scorecard",
    auditedSourceAssetCount: 7,
  },
  {
    workflowKey: "marketing-strategy",
    key: "objectives",
    title: "Objectives",
    order: 2,
    parentArtifactDefinitionKey: "ms_objectives_kpi_plan",
    auditedSourceAssetCount: 4,
  },
  {
    workflowKey: "marketing-strategy",
    key: "strategy",
    title: "Strategy",
    order: 3,
    parentArtifactDefinitionKey: "ms_marketing_strategy_canvas",
    auditedSourceAssetCount: 5,
  },
  {
    workflowKey: "marketing-strategy",
    key: "programmes",
    title: "Programmes",
    order: 4,
    parentArtifactDefinitionKey: "ms_programme_channel_portfolio",
    auditedSourceAssetCount: 4,
  },
  {
    workflowKey: "marketing-strategy",
    key: "plan-budget",
    title: "Plan And Budget",
    order: 5,
    parentArtifactDefinitionKey: "ms_operating_plan_budget",
    auditedSourceAssetCount: 4,
  },
  {
    workflowKey: "gtm",
    key: "market_customer_evidence",
    title: "Market And Customer Evidence",
    order: 0,
    parentArtifactDefinitionKey: "gtm_market_requirements_brief",
    auditedSourceAssetCount: 9,
  },
  {
    workflowKey: "gtm",
    key: "positioning_product_strategy",
    title: "Positioning And Product Strategy",
    order: 1,
    parentArtifactDefinitionKey: "gtm_positioning_product_strategy_canvas",
    auditedSourceAssetCount: 9,
  },
  {
    workflowKey: "gtm",
    key: "commercial_case_risk",
    title: "Commercial Case And Risk",
    order: 2,
    parentArtifactDefinitionKey: "gtm_commercial_case_risk_review",
    auditedSourceAssetCount: 7,
  },
  {
    workflowKey: "gtm",
    key: "release_readiness",
    title: "Release Readiness",
    order: 3,
    parentArtifactDefinitionKey: "gtm_release_readiness_plan",
    auditedSourceAssetCount: 6,
  },
  {
    workflowKey: "gtm",
    key: "demand_enablement",
    title: "Demand And Enablement",
    order: 4,
    parentArtifactDefinitionKey: "gtm_demand_enablement_plan",
    auditedSourceAssetCount: 8,
  },
  {
    workflowKey: "gtm",
    key: "launch_execution",
    title: "Launch Execution And Learning",
    order: 5,
    parentArtifactDefinitionKey: "gtm_launch_execution_plan",
    auditedSourceAssetCount: 4,
  },
];

const marketingWorkflowStageDefinitions: ReadonlyArray<MarketingWorkflowStageDefinition> =
  deepFreeze(
    stageSeeds.map((seed) => ({
      key: seed.key,
      workflowKey: seed.workflowKey,
      version: MARKETING_WORKFLOW_CATALOG_VERSION,
      definition: registryReference(`marketing/stage/${seed.workflowKey}/${seed.key}`),
      title: seed.title,
      order: seed.order,
      parentArtifactDefinitionKey: seed.parentArtifactDefinitionKey,
      sourceFloor: {
        policy: "each-required-child-meets-its-source-floor" as const,
        auditedSourceAssetCount: seed.auditedSourceAssetCount,
      },
      stepDefinitionKeys: [...(stepsByParentKey.get(seed.parentArtifactDefinitionKey) ?? [])]
        .toSorted((left, right) => left.order - right.order)
        .map(({ key }) => key),
    })),
  );

const stagesByWorkflowKey = Map.groupBy(
  marketingWorkflowStageDefinitions,
  ({ workflowKey }) => workflowKey,
);

const marketingWorkflowDefinitions: ReadonlyArray<MarketingWorkflowDefinition> = deepFreeze([
  {
    key: "marketing-strategy",
    version: MARKETING_WORKFLOW_CATALOG_VERSION,
    definition: registryReference("marketing/workflow/marketing-strategy"),
    title: "Marketing Strategy",
    description:
      "Align the commercial goal, diagnose the current system, set objectives, make strategic choices, prioritize programmes, and own the 90-day operating plan and budget.",
    stages: [...(stagesByWorkflowKey.get("marketing-strategy") ?? [])].toSorted(
      (left, right) => left.order - right.order,
    ),
  },
  {
    key: "gtm",
    version: MARKETING_WORKFLOW_CATALOG_VERSION,
    definition: registryReference("marketing/workflow/gtm"),
    title: "Go To Market",
    description:
      "Build the market case, product and positioning strategy, commercial risk view, release readiness, demand system, and owned launch execution and learning plan.",
    stages: [...(stagesByWorkflowKey.get("gtm") ?? [])].toSorted(
      (left, right) => left.order - right.order,
    ),
  },
]);

export interface MarketingWorkflowCatalog {
  readonly key: typeof MARKETING_WORKFLOW_CATALOG_KEY;
  readonly version: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly workflows: ReadonlyArray<MarketingWorkflowDefinition>;
  readonly parents: ReadonlyArray<MarketingParentArtifactDefinition>;
  readonly steps: ReadonlyArray<MarketingStepArtifactDefinition>;
}

const marketingWorkflowCatalog: MarketingWorkflowCatalog = deepFreeze({
  key: MARKETING_WORKFLOW_CATALOG_KEY,
  version: MARKETING_WORKFLOW_CATALOG_VERSION,
  workflows: marketingWorkflowDefinitions,
  parents: marketingParentArtifactDefinitions,
  steps: marketingStepArtifactDefinitions,
});

const versionedKey = (version: number, key: string): string => `${version}/${key}`;

const artifactDefinitionsByKey = new Map<string, MarketingArtifactDefinition>(
  [...marketingParentArtifactDefinitions, ...marketingStepArtifactDefinitions].map((definition) => [
    versionedKey(definition.version, definition.key),
    definition,
  ]),
);
const workflowDefinitionsByKey = new Map(
  marketingWorkflowDefinitions.map((definition) => [
    versionedKey(definition.version, definition.key),
    definition,
  ]),
);
const stageDefinitionsByReference = new Map(
  marketingWorkflowDefinitions.flatMap((workflow) =>
    workflow.stages.map(
      (stage) => [versionedKey(stage.version, `${workflow.key}/${stage.key}`), stage] as const,
    ),
  ),
);
const familyRegistrationsByReference = new Map(
  familyRegistrations.map((registration) => [
    versionedKey(registration.version, registration.family),
    registration,
  ]),
);
const rendererRegistrationsByReference = new Map(
  rendererRegistrations.map((registration) => [
    versionedKey(registration.renderer.version, registration.renderer.key),
    registration,
  ]),
);
const stageDecisionRuleRegistrationsByReference = new Map([
  [
    versionedKey(stageDecisionRuleRegistration.version, stageDecisionRuleRegistration.key),
    stageDecisionRuleRegistration,
  ],
]);

const cloneFrozen = <T>(value: T): T => deepFreeze(structuredClone(value));

const compareCanonicalText = (left: string, right: string): number => {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
};

const equivalentStringArrays = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>,
): boolean => left.length === right.length && left.every((value, index) => value === right[index]);

const canonicalJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Readonly<Record<string, unknown>>)
        .toSorted(([left], [right]) => compareCanonicalText(left, right))
        .map(([key, child]) => [key, canonicalJson(child)]),
    );
  }
  return value;
};

const sha256 = (value: unknown): string =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify(canonicalJson(value)))
    .digest("hex");

export interface MarketingWorkflowGoldenManifest {
  readonly format: "auldric-marketing-workflow-golden-manifest-v1";
  readonly catalogKey: typeof MARKETING_WORKFLOW_CATALOG_KEY;
  readonly catalogVersion: typeof MARKETING_WORKFLOW_CATALOG_VERSION;
  readonly rowCount: 71;
  readonly sha256: string;
  readonly rows: ReadonlyArray<MarketingStepArtifactDefinition>;
}

const marketingWorkflowGoldenRows = deepFreeze(
  marketingStepArtifactDefinitions.map((definition) => cloneFrozen(definition)),
);

export const MARKETING_WORKFLOW_GOLDEN_MANIFEST_SHA256 =
  "3308a7622df0bf654603ca614b365037a5af86b5adbe080a242f8928ea7445c2" as const;

const marketingWorkflowGoldenManifest: MarketingWorkflowGoldenManifest = deepFreeze({
  format: "auldric-marketing-workflow-golden-manifest-v1",
  catalogKey: MARKETING_WORKFLOW_CATALOG_KEY,
  catalogVersion: MARKETING_WORKFLOW_CATALOG_VERSION,
  rowCount: 71,
  sha256: MARKETING_WORKFLOW_GOLDEN_MANIFEST_SHA256,
  rows: marketingWorkflowGoldenRows,
});

export const getMarketingWorkflowCatalog = (): MarketingWorkflowCatalog =>
  cloneFrozen(marketingWorkflowCatalog);

export const getMarketingWorkflowGoldenManifest = (): MarketingWorkflowGoldenManifest =>
  cloneFrozen(marketingWorkflowGoldenManifest);

export const listMarketingStepArtifactDefinitions =
  (): ReadonlyArray<MarketingStepArtifactDefinition> =>
    cloneFrozen(marketingStepArtifactDefinitions);

export const listMarketingParentArtifactDefinitions =
  (): ReadonlyArray<MarketingParentArtifactDefinition> =>
    cloneFrozen(marketingParentArtifactDefinitions);

export const listMarketingWorkflowDefinitions = (): ReadonlyArray<MarketingWorkflowDefinition> =>
  cloneFrozen(marketingWorkflowDefinitions);

export const listMarketingArtifactFamilyRegistrations =
  (): ReadonlyArray<MarketingArtifactFamilyRegistration> => cloneFrozen(familyRegistrations);

export const listMarketingArtifactRendererRegistrations =
  (): ReadonlyArray<MarketingArtifactRendererRegistration> => cloneFrozen(rendererRegistrations);

export const listMarketingStageDecisionRuleRegistrations =
  (): ReadonlyArray<MarketingStageDecisionRuleRegistration> =>
    cloneFrozen([...stageDecisionRuleRegistrationsByReference.values()]);

export const getMarketingArtifactDefinition = (
  key: string,
  version: number = MARKETING_WORKFLOW_CATALOG_VERSION,
): MarketingArtifactDefinition | undefined => {
  const definition = artifactDefinitionsByKey.get(versionedKey(version, key));
  return definition === undefined ? undefined : cloneFrozen(definition);
};

export const getMarketingWorkflowDefinition = (
  key: MarketingWorkflowKey,
  version: number = MARKETING_WORKFLOW_CATALOG_VERSION,
): MarketingWorkflowDefinition | undefined => {
  const definition = workflowDefinitionsByKey.get(versionedKey(version, key));
  return definition === undefined ? undefined : cloneFrozen(definition);
};

export const getMarketingWorkflowStageDefinition = (
  workflow: MarketingWorkflowKey,
  key: string,
  version: number = MARKETING_WORKFLOW_CATALOG_VERSION,
): MarketingWorkflowStageDefinition | undefined => {
  const definition = stageDefinitionsByReference.get(versionedKey(version, `${workflow}/${key}`));
  return definition === undefined ? undefined : cloneFrozen(definition);
};

export const getMarketingArtifactFamilyRegistration = (
  family: MarketingArtifactFamily,
  version: number = MARKETING_WORKFLOW_CATALOG_VERSION,
): MarketingArtifactFamilyRegistration | undefined => {
  const registration = familyRegistrationsByReference.get(versionedKey(version, family));
  return registration === undefined ? undefined : cloneFrozen(registration);
};

export const getMarketingArtifactRendererRegistration = (
  key: string,
  version: number = MARKETING_WORKFLOW_CATALOG_VERSION,
): MarketingArtifactRendererRegistration | undefined => {
  const registration = rendererRegistrationsByReference.get(versionedKey(version, key));
  return registration === undefined ? undefined : cloneFrozen(registration);
};

export const getMarketingStageDecisionRuleRegistration = (
  version: number = MARKETING_WORKFLOW_CATALOG_VERSION,
): MarketingStageDecisionRuleRegistration | undefined => {
  const registration = stageDecisionRuleRegistrationsByReference.get(
    versionedKey(version, "marketing/stage-decision"),
  );
  return registration === undefined ? undefined : cloneFrozen(registration);
};

export const isMarketingArtifactSchemaReference = (
  reference: MarketingCanonicalSchemaReference,
): boolean =>
  familyRegistrations.some(
    ({ schema }) => schema.key === reference.key && schema.version === reference.version,
  );

export const isMarketingArtifactRendererReference = (
  reference: MarketingRegisteredRendererReference,
): boolean => rendererRegistrationsByReference.has(versionedKey(reference.version, reference.key));

export const validateMarketingWorkflowCatalog = (): ReadonlyArray<string> => {
  const issues: string[] = [];
  const definitionKeys = new Set<string>();
  const registeredEnumFields = new Set<string>();
  const sourceFloorKeys = new Set<string>();
  const stageReferences = new Set<string>();
  const parentMembershipCount = new Map<string, number>();
  const stepMembershipCount = new Map<string, number>();
  for (const definition of [
    ...marketingParentArtifactDefinitions,
    ...marketingStepArtifactDefinitions,
  ]) {
    if (definitionKeys.has(definition.key))
      issues.push(`duplicate artifact definition: ${definition.key}`);
    definitionKeys.add(definition.key);
    const fieldKeys = definition.fields.map(({ key }) => key);
    if (new Set(fieldKeys).size !== fieldKeys.length)
      issues.push(`duplicate fields: ${definition.key}`);
    for (const field of definition.fields) {
      if (field.value.kind === "enum") {
        const reference = `${definition.key}/${field.key}`;
        registeredEnumFields.add(reference);
        if (
          field.value.values.length === 0 ||
          new Set(field.value.values).size !== field.value.values.length
        ) {
          issues.push(`invalid enum values: ${reference}`);
        }
      }
    }
    const familyRegistration = familyRegistrationsByReference.get(
      versionedKey(definition.version, definition.family),
    );
    const rendererRegistration = rendererRegistrationsByReference.get(
      versionedKey(definition.renderer.version, definition.renderer.key),
    );
    if (
      familyRegistration === undefined ||
      familyRegistration.schema.key !== definition.schema.key ||
      familyRegistration.schema.version !== definition.schema.version ||
      familyRegistration.renderer.key !== definition.renderer.key ||
      familyRegistration.renderer.version !== definition.renderer.version ||
      rendererRegistration?.family !== definition.family
    ) {
      issues.push(`artifact family/schema/renderer mismatch: ${definition.key}`);
    }
    const expectedDefinitionKey = `marketing/artifact/${definition.kind}/${definition.key}`;
    if (
      definition.definition.key !== expectedDefinitionKey ||
      definition.definition.version !== definition.version ||
      definition.extension.key !== `marketing/artifact-extension/${definition.key}` ||
      definition.extension.version !== definition.version
    ) {
      issues.push(`artifact profile registration mismatch: ${definition.key}`);
    }
    if (sourceFloorKeys.has(definition.sourceFloor.key)) {
      issues.push(`duplicate source-floor profile: ${definition.sourceFloor.key}`);
    }
    sourceFloorKeys.add(definition.sourceFloor.key);
    if (definition.sourceFloor.key !== `marketing/source-floor/${definition.key}`) {
      issues.push(`source-floor profile mismatch: ${definition.key}`);
    }
    const requirementKinds = definition.sourceFloor.requirements.map(({ kind }) => kind);
    if (
      new Set(requirementKinds).size !== requirementKinds.length ||
      !equivalentStringArrays(
        requirementKinds.toSorted(compareCanonicalText),
        [...definition.sourceFloor.acceptedSourceKinds].toSorted(compareCanonicalText),
      )
    ) {
      issues.push(`source-floor kind registration mismatch: ${definition.key}`);
    }
    if (definition.sourceFloor.acceptedSourceKinds.includes("transcript")) {
      issues.push(`transcript is not an approved workflow source kind: ${definition.key}`);
    }
    if (
      definition.sourceFloor.requirements.some(
        ({ freshnessPolicy }) => freshnessPolicy !== definition.sourceFloor.freshnessPolicy,
      )
    ) {
      issues.push(`source-floor freshness registration mismatch: ${definition.key}`);
    }
    if (
      definition.kind === "step" &&
      !definition.sourceFloor.requirements.some(
        ({ kind, requirement, minimumDistinctSourceRevisions }) =>
          kind === "workspace-document" &&
          requirement === "required" &&
          minimumDistinctSourceRevisions === 1,
      )
    ) {
      issues.push(
        `step source-floor must require its classified workspace document: ${definition.key}`,
      );
    }
    if (
      definition.kind === "step" &&
      definition.family === "dashboard" &&
      (definition.sourceFloor.minimumDistinctSourceRevisions < 2 ||
        definition.sourceFloor.acceptedSourceKinds.includes("transcript") ||
        definition.sourceFloor.freshnessPolicy !== "current-required")
    ) {
      issues.push(`dashboard source floor is not decision-safe: ${definition.key}`);
    }
  }
  for (const reference of Object.keys(enumValuesByProfileField)) {
    if (!registeredEnumFields.has(reference)) issues.push(`unused enum registration: ${reference}`);
  }
  if (marketingWorkflowDefinitions.length !== 2) {
    issues.push("catalog must contain exactly Marketing Strategy and GTM workflows");
  }
  for (const workflow of marketingWorkflowDefinitions) {
    if (workflow.stages.length !== 6) issues.push(`${workflow.key} must have six stages`);
    workflow.stages.forEach((stage, order) => {
      const stageReference = `${workflow.key}/${stage.key}`;
      if (stageReferences.has(stageReference)) issues.push(`duplicate stage: ${stageReference}`);
      stageReferences.add(stageReference);
      if (stage.workflowKey !== workflow.key) {
        issues.push(`stage workflow mismatch: ${stageReference}`);
      }
      if (stage.order !== order)
        issues.push(`non-contiguous stage order: ${workflow.key}/${stage.key}`);
      if (stage.sourceFloor.auditedSourceAssetCount !== stage.stepDefinitionKeys.length) {
        issues.push(`stage source inventory mismatch: ${stageReference}`);
      }
      parentMembershipCount.set(
        stage.parentArtifactDefinitionKey,
        (parentMembershipCount.get(stage.parentArtifactDefinitionKey) ?? 0) + 1,
      );
      const parent = artifactDefinitionsByKey.get(
        versionedKey(stage.version, stage.parentArtifactDefinitionKey),
      );
      if (
        parent?.kind !== "parent" ||
        parent.workflowKey !== workflow.key ||
        parent.stageKey !== stage.key
      ) {
        issues.push(`invalid stage parent: ${workflow.key}/${stage.key}`);
      }
      if (
        parent?.kind === "parent" &&
        (parent.expectedStepDefinitionKeys.length !== stage.stepDefinitionKeys.length ||
          parent.expectedStepDefinitionKeys.some(
            (key, index) => key !== stage.stepDefinitionKeys[index],
          ))
      ) {
        issues.push(`parent child order mismatch: ${stageReference}`);
      }
      const steps = stage.stepDefinitionKeys.map((key) =>
        artifactDefinitionsByKey.get(versionedKey(stage.version, key)),
      );
      if (steps.some((definition) => definition?.kind !== "step")) {
        issues.push(`invalid stage child membership: ${workflow.key}/${stage.key}`);
      }
      steps.forEach((definition, order) => {
        if (definition?.kind === "step") {
          stepMembershipCount.set(
            definition.key,
            (stepMembershipCount.get(definition.key) ?? 0) + 1,
          );
          if (
            definition.workflowKey !== workflow.key ||
            definition.stageKey !== stage.key ||
            definition.parentArtifactDefinitionKey !== stage.parentArtifactDefinitionKey
          ) {
            issues.push(`child hierarchy mismatch: ${definition.key}`);
          }
          if (definition.order !== order) {
            issues.push(`non-contiguous step order: ${definition.key}`);
          }
        }
      });
    });
  }
  for (const parent of marketingParentArtifactDefinitions) {
    if (parentMembershipCount.get(parent.key) !== 1) {
      issues.push(`parent must belong to exactly one stage: ${parent.key}`);
    }
  }
  for (const child of marketingStepArtifactDefinitions) {
    if (stepMembershipCount.get(child.key) !== 1) {
      issues.push(`child must belong to exactly one stage: ${child.key}`);
    }
  }
  if (marketingStepArtifactDefinitions.length !== 71)
    issues.push("catalog must contain 71 child artifacts");
  if (
    marketingStepArtifactDefinitions.filter(
      ({ workflowKey }) => workflowKey === "marketing-strategy",
    ).length !== 28
  ) {
    issues.push("Marketing Strategy must contain 28 child artifacts");
  }
  if (
    marketingStepArtifactDefinitions.filter(({ workflowKey }) => workflowKey === "gtm").length !==
    43
  ) {
    issues.push("GTM must contain 43 child artifacts");
  }
  if (marketingParentArtifactDefinitions.length !== 12)
    issues.push("catalog must contain 12 parent artifacts");
  if (new Set(marketingStepArtifactDefinitions.map(({ family }) => family)).size !== 7) {
    issues.push("all seven artifact families must be represented");
  }
  if (familyRegistrations.length !== marketingArtifactFamilies.length) {
    issues.push("all seven family/schema registrations must be exact");
  }
  if (rendererRegistrations.length !== marketingArtifactFamilies.length) {
    issues.push("all seven renderer registrations must be exact");
  }
  if (stageDecisionRuleRegistrationsByReference.size !== 1) {
    issues.push("the versioned composite stage-decision rule must be registered exactly once");
  }
  for (const familyRegistration of familyRegistrations) {
    const renderer = rendererRegistrationsByReference.get(
      versionedKey(familyRegistration.renderer.version, familyRegistration.renderer.key),
    );
    if (
      renderer?.family !== familyRegistration.family ||
      renderer.projectionKind !== familyRegistration.projectionKind
    ) {
      issues.push(`family renderer mismatch: ${familyRegistration.family}`);
    }
  }
  if (
    marketingWorkflowGoldenManifest.rowCount !== 71 ||
    marketingWorkflowGoldenManifest.rows.length !== 71 ||
    marketingWorkflowGoldenManifest.sha256 !== sha256(marketingWorkflowGoldenManifest.rows)
  ) {
    issues.push("golden manifest authentication failed");
  }
  return issues.toSorted();
};

const catalogIssues = validateMarketingWorkflowCatalog();
if (catalogIssues.length > 0) {
  throw new Error(`Invalid Marketing workflow catalog: ${catalogIssues.join("; ")}`);
}
