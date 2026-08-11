import { assert, describe, it } from "@effect/vitest";

import {
  getMarketingArtifactDefinition,
  getMarketingArtifactRendererRegistration,
  getMarketingWorkflowCatalog,
  getMarketingWorkflowGoldenManifest,
  listMarketingArtifactFamilyRegistrations,
  listMarketingArtifactRendererRegistrations,
  listMarketingParentArtifactDefinitions,
  listMarketingStepArtifactDefinitions,
  listMarketingStageDecisionRuleRegistrations,
  MARKETING_WORKFLOW_GOLDEN_MANIFEST_SHA256,
  marketingArtifactFamilies,
  validateMarketingWorkflowCatalog,
} from "./workflowCatalog.ts";

const exactStepKeys = [
  "ms_1_alignment_1_1_balanced_scorecard_strategy_map",
  "ms_1_alignment_1_2_core_values_worksheet",
  "ms_1_alignment_1_3_vision_statement_worksheet",
  "ms_1_alignment_1_4_marketing_business_alignment_tool",
  "ms_2_analysis_2_1_key_marketing_metrics_dashboard",
  "ms_2_analysis_2_2_brand_assessment_tool",
  "ms_2_analysis_2_3_market_segmentation_analysis_tool",
  "ms_2_analysis_2_4_competitive_analysis_toolxlsx",
  "ms_2_analysis_2_6_marketing_skills_matrix",
  "ms_2_analysis_2_5_world_class_marketing_organization_maturity_model",
  "ms_2_analysis_2_7_demand_generation_roles_matrix",
  "ms_3_objectives_3_1_marketing_funnel_calculator",
  "ms_3_objectives_3_2_marketing_strategy_scorecard",
  "new_folder_with_items_business_strategy_metrics_dashboard",
  "new_folder_with_items_brand_strategy_scorecard",
  "ms_4_strategy_4_1_customer_profile_template",
  "ms_4_strategy_4_2_positioning_statement_worksheet",
  "ms_4_strategy_4_3_buying_process_stage_template",
  "ms_4_strategy_4_4_pricing_strategy_worksheet",
  "ms_4_strategy_4_5_customer_journey_map",
  "ms_5_programmes_marketing_channel_ranking_tool",
  "ms_5_programmes_message_mapping_tool",
  "ms_5_programmes_marketing_campaign_planning_checklist",
  "1_5_high_performance_abm_best_practices_guide",
  "ms_6_plan_budget_6_1_marketing_budget_template",
  "new_folder_with_items_crm_program_metrics_dashboard",
  "new_folder_with_items_gap_analysis_tool_advanced",
  "marketing_strategy_playbook",
  "1_2_market_research_playbook",
  "1_3_market_requirements_document",
  "1_4_buyer_persona_template",
  "1_5_market_segmentation_analysis_tool",
  "1_6_product_profitability_analysis_tool_new",
  "1_7_win_loss_analysis_tool",
  "1_8_competitive_analysis_tool_updated",
  "1_9_product_development_charter",
  "1_1_customer_journey_map",
  "go_to_market_stage_2_2_1_positioning_statement_worksheet",
  "go_to_market_stage_2_2_2_product_features_prioritization_tool",
  "go_to_market_stage_2_2_3_product_roadmap_template",
  "go_to_market_stage_2_2_4_bcg_matrix",
  "go_to_market_stage_2_2_5_pricing_strategy_worksheet",
  "go_to_market_stage_2_2_6_build_vs_buy_decision_matrix",
  "go_to_market_stage_2_2_7_marketing_strategy_scorecard",
  "go_to_market_stage_2_2_8_product_business_case",
  "go_to_market_stage_2_2_8_business_case",
  "3_1_product_development_prioritization_tool",
  "3_2_product_development_budget",
  "3_3_break_even_analysis_tool",
  "3_4_income_statement_worksheet",
  "3_5_risk_analysis_fishbone_tool",
  "3_6_risk_assessment_template",
  "3_7_risk_management_plan",
  "4_1_product_gap_analysis_tool",
  "4_2_product_feature_competitive_analysis",
  "4_3_product_applications_worksheet",
  "4_4_product_feature_release_schedule",
  "4_5_project_status_report_template",
  "4_6_dm_project_management_playbook",
  "5_1_buying_process_stage_template",
  "5_2_unique_selling_proposition_worksheet",
  "5_3_message_mapping_tool",
  "5_4_content_marketing_playbook",
  "5_6_lead_generation_playbook",
  "5_7_dm_public_relations_plan_playbook",
  "5_7_dm_social_media_marketing_framework",
  "5_8_dm_sales_enablement_plan_playbook",
  "6_1_product_launch_plan_template",
  "6_2_product_launch_team_charter",
  "6_3_product_launch_checklist",
  "6_4_customer_engagement_plan_playbook",
] as const;

describe("Marketing workflow catalog", () => {
  it("matches the authenticated exact 71-row golden manifest", () => {
    const manifest = getMarketingWorkflowGoldenManifest();
    assert.equal(manifest.rowCount, 71);
    assert.equal(
      manifest.sha256,
      "3f42f42646dc85034e6bd51a894b13925085364b7c5bfdb53c4a1d5115f4ef44",
    );
    assert.equal(manifest.sha256, MARKETING_WORKFLOW_GOLDEN_MANIFEST_SHA256);
    assert.deepStrictEqual(
      manifest.rows.map(({ key }) => key),
      [...exactStepKeys],
    );
    assert.deepStrictEqual(validateMarketingWorkflowCatalog(), []);
  });

  it("preserves the exact two six-stage hierarchies and 28/43 distribution", () => {
    const catalog = getMarketingWorkflowCatalog();
    assert.deepStrictEqual(
      catalog.workflows.map(({ key, stages }) => [
        key,
        stages.map(({ key: stageKey }) => stageKey),
        stages.map(({ stepDefinitionKeys }) => stepDefinitionKeys.length),
      ]),
      [
        [
          "marketing-strategy",
          ["alignment", "analysis", "objectives", "strategy", "programmes", "plan-budget"],
          [4, 7, 4, 5, 4, 4],
        ],
        [
          "gtm",
          [
            "market_customer_evidence",
            "positioning_product_strategy",
            "commercial_case_risk",
            "release_readiness",
            "demand_enablement",
            "launch_execution",
          ],
          [9, 9, 7, 6, 8, 4],
        ],
      ],
    );
    assert.equal(listMarketingStepArtifactDefinitions().length, 71);
    assert.equal(listMarketingParentArtifactDefinitions().length, 12);
    assert.equal(listMarketingArtifactFamilyRegistrations().length, 7);
    assert.equal(listMarketingArtifactRendererRegistrations().length, 7);
    assert.equal(listMarketingStageDecisionRuleRegistrations().length, 1);
  });

  it("keeps positioning target textual and every enum profile closed", () => {
    const positioning = getMarketingArtifactDefinition(
      "go_to_market_stage_2_2_1_positioning_statement_worksheet",
    );
    assert.equal(positioning?.fields[0]?.key, "target");
    assert.equal(positioning?.fields[0]?.value.kind, "text");
    for (const definition of [
      ...listMarketingStepArtifactDefinitions(),
      ...listMarketingParentArtifactDefinitions(),
    ]) {
      for (const field of definition.fields) {
        if (field.value.kind === "enum") {
          assert.ok(field.value.values.length > 0);
          assert.equal(new Set(field.value.values).size, field.value.values.length);
        }
      }
    }
  });

  it("does not expose mutable registry references and makes dashboards source-safe", () => {
    const first = getMarketingWorkflowCatalog();
    const second = getMarketingWorkflowCatalog();
    assert.notEqual(first, second);
    assert.equal(Object.isFrozen(first), true);
    assert.equal(Object.isFrozen(first.steps), true);
    assert.equal(Object.isFrozen(first.steps[0]?.fields), true);
    assert.equal(Object.isFrozen(marketingArtifactFamilies), true);
    const renderer = getMarketingArtifactRendererRegistration("marketing/renderer/dashboard");
    assert.equal(renderer?.family, "dashboard");
    assert.equal(Object.isFrozen(renderer), true);
    const steps = listMarketingStepArtifactDefinitions();
    assert.equal(new Set(steps.map(({ sourceFloor }) => sourceFloor.key)).size, 71);
    for (const step of steps) {
      assert.equal(step.sourceFloor.key, `marketing/source-floor/${step.key}`);
      assert.deepStrictEqual(step.sourceFloor.acceptedSourceKinds, [
        "workspace-document",
        "previous-artifact",
        "manual-answer",
      ]);
      assert.ok(
        step.sourceFloor.requirements.some(
          ({ kind, requirement, minimumDistinctSourceRevisions }) =>
            kind === "workspace-document" &&
            requirement === "required" &&
            minimumDistinctSourceRevisions === 1,
        ),
      );
    }
    for (const dashboard of steps.filter(({ family }) => family === "dashboard")) {
      assert.isAtLeast(dashboard.sourceFloor.minimumDistinctSourceRevisions, 2);
      assert.equal(dashboard.sourceFloor.acceptedSourceKinds.includes("transcript"), false);
      assert.equal(dashboard.sourceFloor.freshnessPolicy, "current-required");
    }
  });
});
