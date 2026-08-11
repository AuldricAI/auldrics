import type { MarketingWorkspaceContentOperation } from "./authorization.ts";
import { marketingWorkspaceRoleAllows } from "./authorization.ts";
import type { MarketingWorkspaceRole } from "./identity.ts";
import {
  type MarketingApprovalAction,
  type MarketingAuditAction,
  type MarketingAuditCapacity,
  MarketingAuditValidationError,
  type MarketingReviewAction,
  type MarketingReviewState,
} from "./provenance.ts";

export interface MarketingReviewTransitionPolicy {
  readonly action: MarketingAuditAction;
  readonly capacity: MarketingAuditCapacity;
  readonly beforeStates: ReadonlyArray<MarketingReviewState>;
  readonly afterState: MarketingReviewState;
  readonly objectKind: "review" | "decision";
}

export const marketingReviewTransitionPolicy = {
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
} as const satisfies Record<MarketingAuditAction, MarketingReviewTransitionPolicy>;

const operationByCapacity = {
  author: "save",
  reviewer: "review",
  approver: "approve",
} as const satisfies Record<MarketingAuditCapacity, MarketingWorkspaceContentOperation>;

export function marketingAuditCapacityOperation(
  capacity: MarketingAuditCapacity,
): MarketingWorkspaceContentOperation {
  return operationByCapacity[capacity];
}

export function marketingWorkspaceRoleAllowsAuditCapacity(
  role: MarketingWorkspaceRole,
  capacity: MarketingAuditCapacity,
): boolean {
  return marketingWorkspaceRoleAllows(role, marketingAuditCapacityOperation(capacity));
}

export function resolveMarketingReviewTransition(
  action: MarketingAuditAction,
  beforeState: MarketingReviewState,
): MarketingReviewTransitionPolicy {
  const policy = marketingReviewTransitionPolicy[action];
  if (!policy.beforeStates.some((allowed) => allowed === beforeState)) {
    throw new MarketingAuditValidationError({ reason: "invalid_transition", action });
  }
  return policy;
}

export function isMarketingReviewAction(
  action: MarketingAuditAction,
): action is MarketingReviewAction {
  switch (action) {
    case "request-review":
    case "request-changes":
    case "resubmit":
    case "complete-review":
      return true;
    case "approve":
    case "reject":
    case "reopen":
      return false;
  }
}

export function isMarketingApprovalAction(
  action: MarketingAuditAction,
): action is MarketingApprovalAction {
  return !isMarketingReviewAction(action);
}
