import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { MarketingCanonicalContentOperation } from "./canonical.ts";
import { MarketingCanonicalAuthorizationError } from "./canonicalErrors.ts";
import type { MarketingCanonicalAuthorizationRequirement } from "./canonicalStore.ts";
import type { MarketingWorkspaceRole } from "./identity.ts";

export const MarketingWorkspaceContentOperation = Schema.Literals([
  "list",
  "read",
  "search",
  "export",
  "create",
  "edit",
  "save",
  "review",
  "approve",
]);
export type MarketingWorkspaceContentOperation = typeof MarketingWorkspaceContentOperation.Type;

const operationsByRole = {
  viewer: new Set<MarketingWorkspaceContentOperation>(["list", "read", "search", "export"]),
  editor: new Set<MarketingWorkspaceContentOperation>([
    "list",
    "read",
    "search",
    "export",
    "create",
    "edit",
    "save",
  ]),
  reviewer: new Set<MarketingWorkspaceContentOperation>([
    "list",
    "read",
    "search",
    "export",
    "create",
    "edit",
    "save",
    "review",
  ]),
  approver: new Set<MarketingWorkspaceContentOperation>([
    "list",
    "read",
    "search",
    "export",
    "create",
    "edit",
    "save",
    "review",
    "approve",
  ]),
} satisfies Record<MarketingWorkspaceRole, ReadonlySet<MarketingWorkspaceContentOperation>>;

const canonicalOperationCategory = {
  "list-canonical-inventory": "list",
  "list-canonical-revisions": "list",
  "query-canonical-facts": "search",
  "export-canonical-snapshot": "export",
  "read-canonical-object": "read",
  "create-source": "create",
  "edit-source": "edit",
  "create-workflow-instance": "create",
  "edit-workflow-instance": "edit",
  "create-plan": "create",
  "edit-plan": "edit",
  "create-artifact": "create",
  "save-artifact-revision": "save",
  "create-review": "save",
  "record-review-revision": "review",
  "resubmit-review-revision": "save",
  "create-decision": "approve",
  "record-decision-revision": "approve",
  "create-next-action": "create",
  "edit-next-action": "edit",
  "save-registered-output": "save",
  "save-registered-output-revision": "save",
} satisfies Record<MarketingCanonicalContentOperation, MarketingWorkspaceContentOperation>;

export function marketingWorkspaceRoleAllows(
  role: MarketingWorkspaceRole,
  operation: MarketingWorkspaceContentOperation,
): boolean {
  return operationsByRole[role].has(operation);
}

export function marketingCanonicalOperationCategory(
  operation: MarketingCanonicalContentOperation,
): MarketingWorkspaceContentOperation {
  return canonicalOperationCategory[operation];
}

function denied(): MarketingCanonicalAuthorizationError {
  return new MarketingCanonicalAuthorizationError({ reason: "content_operation_denied" });
}

export interface MarketingRoleAuthorization<RequestAuthority> {
  readonly authorizeCanonical: (
    requestAuthority: RequestAuthority,
    requirement: MarketingCanonicalAuthorizationRequirement,
  ) => Effect.Effect<void, MarketingCanonicalAuthorizationError>;
}

export function makeMarketingRoleAuthorization<
  RequestAuthority,
>(): MarketingRoleAuthorization<RequestAuthority> {
  const authorizeCanonical: MarketingRoleAuthorization<RequestAuthority>["authorizeCanonical"] = (
    _requestAuthority,
    requirement,
  ) =>
    marketingWorkspaceRoleAllows(
      requirement.resolvedMarketingRole,
      marketingCanonicalOperationCategory(requirement.operation),
    )
      ? Effect.void
      : Effect.fail(denied());

  return { authorizeCanonical };
}
