import { assert, describe, it } from "@effect/vitest";

import {
  getMarketingArtifactDefinition,
  getMarketingWorkflowDefinition,
  marketingArtifactFamilies,
  marketingParentArtifactDefinitions,
  marketingStepArtifactDefinitions,
  marketingWorkflowCatalog,
  validateMarketingWorkflowCatalog,
} from "./workflowCatalog.ts";

describe("Marketing workflow catalog", () => {
  it("preserves the approved six-stage Strategy and GTM hierarchy", () => {
    assert.deepStrictEqual(validateMarketingWorkflowCatalog(), []);
    assert.equal(marketingWorkflowCatalog.version, 1);
    assert.equal(marketingWorkflowCatalog.workflows.length, 2);
    assert.deepStrictEqual(
      marketingWorkflowCatalog.workflows.map(({ key, stages }) => [key, stages.length]),
      [
        ["marketing-strategy", 6],
        ["gtm", 6],
      ],
    );
    assert.deepStrictEqual(
      marketingWorkflowCatalog.workflows.map(({ key, stages }) => [
        key,
        stages.map(({ key: stageKey }) => stageKey),
      ]),
      [
        [
          "marketing-strategy",
          ["alignment", "analysis", "objectives", "strategy", "programmes", "plan-budget"],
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
        ],
      ],
    );
    assert.deepStrictEqual(
      marketingWorkflowCatalog.workflows.map(({ key, stages }) => [
        key,
        stages.map(({ stepDefinitionKeys }) => stepDefinitionKeys.length),
      ]),
      [
        ["marketing-strategy", [4, 7, 4, 5, 4, 4]],
        ["gtm", [9, 9, 7, 6, 8, 4]],
      ],
    );
  });

  it("registers every audited child and parent exactly once", () => {
    assert.equal(marketingStepArtifactDefinitions.length, 71);
    assert.equal(
      marketingStepArtifactDefinitions.filter(
        ({ workflowKey }) => workflowKey === "marketing-strategy",
      ).length,
      28,
    );
    assert.equal(
      marketingStepArtifactDefinitions.filter(({ workflowKey }) => workflowKey === "gtm").length,
      43,
    );
    assert.equal(marketingParentArtifactDefinitions.length, 12);
    assert.deepStrictEqual(
      [...new Set(marketingStepArtifactDefinitions.map(({ family }) => family))].toSorted(),
      [...marketingArtifactFamilies].toSorted(),
    );
    assert.deepStrictEqual(
      marketingStepArtifactDefinitions
        .filter(({ requirement }) => requirement === "optional")
        .map(({ key }) => key),
      [
        "go_to_market_stage_2_2_4_bcg_matrix",
        "go_to_market_stage_2_2_7_marketing_strategy_scorecard",
      ],
    );
  });

  it("binds every child to one exact family schema, renderer, source floor, and parent", () => {
    for (const child of marketingStepArtifactDefinitions) {
      const parent = getMarketingArtifactDefinition(child.parentArtifactDefinitionKey);
      assert.equal(parent?.kind, "parent");
      if (parent?.kind !== "parent") continue;
      assert.equal(parent?.workflowKey, child.workflowKey);
      assert.equal(parent?.stageKey, child.stageKey);
      assert.equal(parent?.expectedStepDefinitionKeys.includes(child.key), true);
      assert.equal(child.schema.key, `marketing/artifact/${child.family}`);
      assert.equal(child.renderer.key, `marketing/renderer/${child.family}`);
      assert.equal(child.sourceFloor.minimumAcceptedSources, 1);
      assert.equal(child.sourceFloor.sourceContentUse, "evidence-only");
      assert.ok(child.auditedSourceLocator.length > 0);
      assert.ok(child.fields.length > 0);
    }
    for (const workflow of marketingWorkflowCatalog.workflows) {
      for (const stage of workflow.stages) {
        assert.equal(stage.workflowKey, workflow.key);
        assert.equal(stage.sourceFloor.auditedSourceAssetCount, stage.stepDefinitionKeys.length);
      }
    }
  });

  it("keeps the published catalog deeply immutable", () => {
    assert.equal(Object.isFrozen(marketingWorkflowCatalog), true);
    assert.equal(Object.isFrozen(marketingWorkflowCatalog.steps), true);
    assert.equal(Object.isFrozen(marketingWorkflowCatalog.steps[0]), true);
    assert.equal(Object.isFrozen(marketingWorkflowCatalog.steps[0]?.fields), true);
    assert.equal(Object.isFrozen(getMarketingWorkflowDefinition("gtm")?.stages), true);
  });
});
