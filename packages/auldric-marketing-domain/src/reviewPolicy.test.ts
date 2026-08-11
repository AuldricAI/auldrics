import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { MarketingAuditValidationError } from "./provenance.ts";
import {
  marketingAuditCapacityOperation,
  marketingReviewTransitionPolicy,
  marketingWorkspaceRoleAllowsAuditCapacity,
  resolveMarketingReviewTransition,
} from "./reviewPolicy.ts";

const isAuditValidationError = Schema.is(MarketingAuditValidationError);

describe("Marketing review transition policy", () => {
  it("defines every transition and derives state and capacity without caller discretion", () => {
    assert.deepEqual(marketingReviewTransitionPolicy, {
      "request-review": {
        action: "request-review",
        capacity: "author",
        beforeStates: ["draft"],
        afterState: "in-review",
        objectKind: "review",
      },
      "request-changes": {
        action: "request-changes",
        capacity: "reviewer",
        beforeStates: ["in-review"],
        afterState: "changes-requested",
        objectKind: "review",
      },
      resubmit: {
        action: "resubmit",
        capacity: "author",
        beforeStates: ["changes-requested"],
        afterState: "in-review",
        objectKind: "review",
      },
      "complete-review": {
        action: "complete-review",
        capacity: "reviewer",
        beforeStates: ["in-review"],
        afterState: "reviewed",
        objectKind: "review",
      },
      approve: {
        action: "approve",
        capacity: "approver",
        beforeStates: ["reviewed"],
        afterState: "approved",
        objectKind: "decision",
      },
      reject: {
        action: "reject",
        capacity: "approver",
        beforeStates: ["reviewed"],
        afterState: "rejected",
        objectKind: "decision",
      },
      reopen: {
        action: "reopen",
        capacity: "approver",
        beforeStates: ["approved", "rejected"],
        afterState: "in-review",
        objectKind: "decision",
      },
    });
    assert.equal(resolveMarketingReviewTransition("reopen", "rejected").afterState, "in-review");
    let failure: unknown;
    try {
      resolveMarketingReviewTransition("approve", "in-review");
    } catch (cause) {
      failure = cause;
    }
    assert.isTrue(isAuditValidationError(failure));
    if (isAuditValidationError(failure)) {
      assert.equal(failure.reason, "invalid_transition");
    }
  });

  it("maps capacities through the #6 content-operation policy and allows multiple capacities", () => {
    assert.equal(marketingAuditCapacityOperation("author"), "save");
    assert.equal(marketingAuditCapacityOperation("reviewer"), "review");
    assert.equal(marketingAuditCapacityOperation("approver"), "approve");

    assert.isFalse(marketingWorkspaceRoleAllowsAuditCapacity("viewer", "author"));
    assert.isTrue(marketingWorkspaceRoleAllowsAuditCapacity("editor", "author"));
    assert.isFalse(marketingWorkspaceRoleAllowsAuditCapacity("editor", "reviewer"));
    assert.isTrue(marketingWorkspaceRoleAllowsAuditCapacity("reviewer", "author"));
    assert.isTrue(marketingWorkspaceRoleAllowsAuditCapacity("reviewer", "reviewer"));
    assert.isFalse(marketingWorkspaceRoleAllowsAuditCapacity("reviewer", "approver"));
    assert.isTrue(marketingWorkspaceRoleAllowsAuditCapacity("approver", "author"));
    assert.isTrue(marketingWorkspaceRoleAllowsAuditCapacity("approver", "reviewer"));
    assert.isTrue(marketingWorkspaceRoleAllowsAuditCapacity("approver", "approver"));
  });
});
