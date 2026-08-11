import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  MARKETING_APPROVAL_TRANSITION_SCHEMA_KEY,
  MARKETING_AUDIT_SCHEMA_VERSION,
  MARKETING_REVIEW_TRANSITION_SCHEMA_KEY,
  marketingAuditCanonicalContextPlan,
} from "./auditCanonicalAccess.ts";
import {
  type MarketingCanonicalJson,
  MarketingCanonicalRegistryKey,
  type MarketingCanonicalSchemaReference,
  MarketingCanonicalVersion,
} from "./canonical.ts";
import { MarketingCanonicalValidationError } from "./canonicalErrors.ts";
import type { MarketingCanonicalRegistryWriteContext } from "./canonicalStore.ts";
import type { MarketingCanonicalSchemaHandler } from "./evidenceCanonicalRegistry.ts";
import {
  MarketingApprovalTransitionPayload,
  type MarketingAuditTransitionReference,
  type MarketingAuditTransitionPayload,
  MarketingReviewTransitionPayload,
  normalizeMarketingAuditRationale,
} from "./provenance.ts";

export const MARKETING_REVIEW_TRANSITION_SCHEMA: MarketingCanonicalSchemaReference = {
  key: MarketingCanonicalRegistryKey.make(MARKETING_REVIEW_TRANSITION_SCHEMA_KEY),
  version: MarketingCanonicalVersion.make(MARKETING_AUDIT_SCHEMA_VERSION),
};

export const MARKETING_APPROVAL_TRANSITION_SCHEMA: MarketingCanonicalSchemaReference = {
  key: MarketingCanonicalRegistryKey.make(MARKETING_APPROVAL_TRANSITION_SCHEMA_KEY),
  version: MarketingCanonicalVersion.make(MARKETING_AUDIT_SCHEMA_VERSION),
};

function schemaText(reference: MarketingCanonicalSchemaReference): string {
  return `${reference.key}@${reference.version}`;
}

function validationFailure(
  reason: MarketingCanonicalValidationError["reason"],
  context: MarketingCanonicalRegistryWriteContext,
): MarketingCanonicalValidationError {
  return new MarketingCanonicalValidationError({ reason, reference: schemaText(context.schema) });
}

function sameSchema(
  left: MarketingCanonicalSchemaReference,
  right: MarketingCanonicalSchemaReference,
): boolean {
  return left.key === right.key && left.version === right.version;
}

function normalizedPayload(payload: MarketingAuditTransitionPayload): MarketingCanonicalJson {
  const common = {
    format: payload.format,
    aggregateId: payload.aggregateId,
    aggregateVersion: payload.aggregateVersion,
    kind: payload.kind,
    action: payload.action,
    capacity: payload.capacity,
    beforeState: payload.beforeState,
    afterState: payload.afterState,
    subject: payload.subject,
    rationale: normalizeMarketingAuditRationale(payload.rationale),
  };
  if (payload.action === "request-review") return common;
  if (payload.action === "resubmit") {
    return {
      ...common,
      previousSubject: payload.previousSubject,
      previousTransition: payload.previousTransition,
    };
  }
  return { ...common, previousTransition: payload.previousTransition };
}

function normalizeRationaleCandidate(payload: MarketingCanonicalJson): MarketingCanonicalJson {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const record = payload as Readonly<Record<string, MarketingCanonicalJson>>;
  const rationale = record["rationale"];
  return typeof rationale === "string"
    ? { ...record, rationale: normalizeMarketingAuditRationale(rationale) }
    : payload;
}

function exactSubject(
  context: MarketingCanonicalRegistryWriteContext,
  payload: MarketingAuditTransitionPayload,
): boolean {
  const references = context.artifactReferences;
  const reference = references.at(-1);
  const expectedCount = payload.action === "resubmit" ? 2 : 1;
  const previousMatches =
    payload.action !== "resubmit" ||
    (references[0] !== undefined && sameSubject(references[0], payload.previousSubject));
  return (
    references.length === expectedCount &&
    reference !== undefined &&
    sameSubject(reference, payload.subject) &&
    previousMatches
  );
}

function sameSubject(
  left: MarketingAuditTransitionPayload["subject"],
  right: MarketingAuditTransitionPayload["subject"],
): boolean {
  return (
    left.artifactId === right.artifactId &&
    left.revision.revisionId === right.revision.revisionId &&
    left.revision.version === right.revision.version
  );
}

function sameTransitionReference(
  left: MarketingAuditTransitionReference,
  right: MarketingAuditTransitionReference,
): boolean {
  return (
    left.kind === right.kind &&
    left.reference.revision.revisionId === right.reference.revision.revisionId &&
    left.reference.revision.version === right.reference.revision.version &&
    (left.kind === "review"
      ? right.kind === "review" && left.reference.reviewId === right.reference.reviewId
      : right.kind === "decision" && left.reference.decisionId === right.reference.decisionId)
  );
}

function transitionReferenceCount(context: MarketingCanonicalRegistryWriteContext): number {
  return context.reviewReferences.length + context.decisionReferences.length;
}

function validPriorTransitionReference(
  context: MarketingCanonicalRegistryWriteContext,
  payload: MarketingAuditTransitionPayload,
): boolean {
  if (payload.action === "request-review") {
    return transitionReferenceCount(context) === 0;
  }
  if (transitionReferenceCount(context) !== 1) return false;
  const actual = context.reviewReferences[0]
    ? ({ kind: "review", reference: context.reviewReferences[0] } as const)
    : context.decisionReferences[0]
      ? ({ kind: "decision", reference: context.decisionReferences[0] } as const)
      : undefined;
  return actual !== undefined && sameTransitionReference(actual, payload.previousTransition);
}

function exactTrustedPlan(
  context: MarketingCanonicalRegistryWriteContext,
  payload: MarketingAuditTransitionPayload,
): boolean {
  const plan = marketingAuditCanonicalContextPlan(context);
  if (plan === undefined) return false;
  return (
    plan.object.kind === context.object.kind &&
    plan.object.id === context.object.id &&
    plan.action === payload.action &&
    plan.aggregateId === payload.aggregateId &&
    plan.expectedAggregateVersion + 1 === payload.aggregateVersion &&
    plan.beforeState === payload.beforeState &&
    plan.afterState === payload.afterState &&
    sameSubject(plan.subject, payload.subject) &&
    (plan.previousSubject === undefined
      ? payload.action !== "resubmit"
      : payload.action === "resubmit" &&
        sameSubject(plan.previousSubject, payload.previousSubject)) &&
    (plan.previousTransition === undefined
      ? payload.action === "request-review"
      : payload.action !== "request-review" &&
        sameTransitionReference(plan.previousTransition, payload.previousTransition))
  );
}

function compatibleContext(
  context: MarketingCanonicalRegistryWriteContext,
  payload: MarketingAuditTransitionPayload,
): boolean {
  if (
    context.definition !== undefined ||
    context.projection !== undefined ||
    context.sourceLineage.length > 32 ||
    !exactSubject(context, payload) ||
    !validPriorTransitionReference(context, payload) ||
    !exactTrustedPlan(context, payload)
  ) {
    return false;
  }
  if (payload.kind === "review-transition") {
    return context.object.kind === "review" && context.canonicalKey.startsWith("audit/review/");
  }
  return context.object.kind === "decision" && context.canonicalKey.startsWith("audit/approval/");
}

const decodeReviewPayload = Schema.decodeUnknownEffect(MarketingReviewTransitionPayload);
const decodeApprovalPayload = Schema.decodeUnknownEffect(MarketingApprovalTransitionPayload);

export const marketingAuditCanonicalSchemaHandler: MarketingCanonicalSchemaHandler = {
  namespace: "auldric-marketing-audit-v1",
  registrations: [
    { schema: MARKETING_REVIEW_TRANSITION_SCHEMA, objectKind: "review" },
    { schema: MARKETING_APPROVAL_TRANSITION_SCHEMA, objectKind: "decision" },
  ],
  validatePayload: (context, payload) => {
    let candidate: MarketingCanonicalJson;
    try {
      candidate = normalizeRationaleCandidate(payload);
    } catch {
      return Effect.fail(validationFailure("payload_schema_invalid", context));
    }
    const validate = (decoded: MarketingAuditTransitionPayload) =>
      compatibleContext(context, decoded)
        ? Effect.succeed(normalizedPayload(decoded))
        : Effect.fail(validationFailure("schema_reference_incompatible", context));
    if (sameSchema(context.schema, MARKETING_REVIEW_TRANSITION_SCHEMA)) {
      return decodeReviewPayload(candidate).pipe(
        Effect.mapError(() => validationFailure("payload_schema_invalid", context)),
        Effect.flatMap(validate),
      );
    }
    if (sameSchema(context.schema, MARKETING_APPROVAL_TRANSITION_SCHEMA)) {
      return decodeApprovalPayload(candidate).pipe(
        Effect.mapError(() => validationFailure("payload_schema_invalid", context)),
        Effect.flatMap(validate),
      );
    }
    return Effect.fail(validationFailure("schema_reference_unregistered", context));
  },
  projectFacts: (context, payload) => {
    const project = (decoded: MarketingAuditTransitionPayload) =>
      compatibleContext(context, decoded)
        ? Effect.succeed([])
        : Effect.fail(validationFailure("projection_fact_invalid", context));
    if (sameSchema(context.schema, MARKETING_REVIEW_TRANSITION_SCHEMA)) {
      return decodeReviewPayload(payload).pipe(
        Effect.flatMap(project),
        Effect.mapError(() => validationFailure("projection_fact_invalid", context)),
      );
    }
    if (sameSchema(context.schema, MARKETING_APPROVAL_TRANSITION_SCHEMA)) {
      return decodeApprovalPayload(payload).pipe(
        Effect.flatMap(project),
        Effect.mapError(() => validationFailure("projection_fact_invalid", context)),
      );
    }
    return Effect.fail(validationFailure("schema_reference_unregistered", context));
  },
};
