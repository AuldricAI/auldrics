import type {
  MarketingCanonicalObjectIdentity,
  MarketingCanonicalSchemaReference,
  MarketingCanonicalRevisionReference,
} from "./canonical.ts";
import type { MarketingCanonicalRegistryWriteContext } from "./canonicalStore.ts";
import type { MarketingAuditAggregateId } from "./identity.ts";
import type {
  MarketingAuditAction,
  MarketingArtifactRevisionSubject,
  MarketingAuditTransitionReference,
  MarketingReviewState,
} from "./provenance.ts";

export const MARKETING_REVIEW_TRANSITION_SCHEMA_KEY = "audit/review-transition";
export const MARKETING_APPROVAL_TRANSITION_SCHEMA_KEY = "audit/approval-transition";
export const MARKETING_AUDIT_SCHEMA_VERSION = 1;

export interface MarketingAuditCanonicalWritePlan {
  readonly action: MarketingAuditAction;
  readonly aggregateId: MarketingAuditAggregateId;
  readonly expectedAggregateVersion: number;
  readonly beforeState: MarketingReviewState;
  readonly afterState: MarketingReviewState;
  readonly subject: MarketingArtifactRevisionSubject;
  readonly previousSubject?: MarketingArtifactRevisionSubject;
  readonly previousTransition?: MarketingAuditTransitionReference;
  readonly object: Extract<
    MarketingCanonicalObjectIdentity,
    { readonly kind: "review" | "decision" }
  >;
}

const writePlans = new WeakMap<object, MarketingAuditCanonicalWritePlan>();
const contextPlans = new WeakMap<object, MarketingAuditCanonicalWritePlan>();

export function isReservedMarketingAuditSchema(schema: MarketingCanonicalSchemaReference): boolean {
  return (
    schema.key === MARKETING_REVIEW_TRANSITION_SCHEMA_KEY ||
    schema.key === MARKETING_APPROVAL_TRANSITION_SCHEMA_KEY
  );
}

export function markMarketingAuditCanonicalWrite<A extends object>(
  input: A,
  plan: MarketingAuditCanonicalWritePlan,
): A {
  writePlans.set(input, plan);
  return input;
}

export function marketingAuditCanonicalWritePlan(
  input: object,
): MarketingAuditCanonicalWritePlan | undefined {
  return writePlans.get(input);
}

export function bindMarketingAuditCanonicalContext(
  context: MarketingCanonicalRegistryWriteContext,
  plan: MarketingAuditCanonicalWritePlan,
): void {
  contextPlans.set(context, plan);
}

export function marketingAuditCanonicalContextPlan(
  context: MarketingCanonicalRegistryWriteContext,
): MarketingAuditCanonicalWritePlan | undefined {
  return contextPlans.get(context);
}

export function exactAuditHeadReference(reference: MarketingAuditTransitionReference): {
  readonly objectKind: "review" | "decision";
  readonly objectId: string;
  readonly revision: MarketingCanonicalRevisionReference;
} {
  return reference.kind === "review"
    ? {
        objectKind: "review",
        objectId: reference.reference.reviewId,
        revision: reference.reference.revision,
      }
    : {
        objectKind: "decision",
        objectId: reference.reference.decisionId,
        revision: reference.reference.revision,
      };
}
