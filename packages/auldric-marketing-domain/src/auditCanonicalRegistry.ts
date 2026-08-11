import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  type MarketingCanonicalJson,
  type MarketingCanonicalObjectKind,
  type MarketingCanonicalProjectionFact,
  MarketingCanonicalRegistryKey,
  type MarketingCanonicalSchemaReference,
  MarketingCanonicalVersion,
} from "./canonical.ts";
import { MarketingCanonicalValidationError } from "./canonicalErrors.ts";
import type { MarketingCanonicalRegistryWriteContext } from "./canonicalStore.ts";
import {
  MarketingApprovalTransitionPayload,
  type MarketingAuditTransitionPayload,
  MarketingReviewTransitionPayload,
  normalizeMarketingAuditRationale,
} from "./provenance.ts";

export const MARKETING_REVIEW_TRANSITION_SCHEMA: MarketingCanonicalSchemaReference = {
  key: MarketingCanonicalRegistryKey.make("audit/review-transition"),
  version: MarketingCanonicalVersion.make(1),
};

export const MARKETING_APPROVAL_TRANSITION_SCHEMA: MarketingCanonicalSchemaReference = {
  key: MarketingCanonicalRegistryKey.make("audit/approval-transition"),
  version: MarketingCanonicalVersion.make(1),
};

interface MarketingAuditCanonicalSchemaRegistration {
  readonly schema: MarketingCanonicalSchemaReference;
  readonly objectKind: MarketingCanonicalObjectKind;
}

/** Structurally matches #9's stable MarketingCanonicalSchemaHandler boundary. */
interface MarketingAuditCanonicalSchemaHandler {
  readonly namespace: string;
  readonly registrations: ReadonlyArray<MarketingAuditCanonicalSchemaRegistration>;
  readonly validatePayload: (
    context: MarketingCanonicalRegistryWriteContext,
    payload: MarketingCanonicalJson,
  ) => Effect.Effect<MarketingCanonicalJson, MarketingCanonicalValidationError>;
  readonly projectFacts: (
    context: MarketingCanonicalRegistryWriteContext,
    payload: MarketingCanonicalJson,
  ) => Effect.Effect<
    ReadonlyArray<MarketingCanonicalProjectionFact>,
    MarketingCanonicalValidationError
  >;
}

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
  return {
    format: payload.format,
    kind: payload.kind,
    action: payload.action,
    capacity: payload.capacity,
    beforeState: payload.beforeState,
    afterState: payload.afterState,
    subject: payload.subject,
    rationale: normalizeMarketingAuditRationale(payload.rationale),
  };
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
  const reference = context.artifactReferences[0];
  return (
    context.artifactReferences.length === 1 &&
    reference !== undefined &&
    reference.artifactId === payload.subject.artifactId &&
    reference.revision.revisionId === payload.subject.revision.revisionId &&
    reference.revision.version === payload.subject.revision.version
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
    return context.expectedVersion === 0 && transitionReferenceCount(context) === 0;
  }
  if (transitionReferenceCount(context) !== 1) return false;
  switch (payload.action) {
    case "request-changes":
    case "complete-review": {
      if (context.expectedVersion === 0) return false;
      const review = context.reviewReferences[0];
      return (
        context.decisionReferences.length === 1 ||
        (review !== undefined &&
          context.object.kind === "review" &&
          review.reviewId === context.object.id &&
          Number(review.revision.version) === Number(context.expectedVersion))
      );
    }
    case "approve":
    case "reject":
      return context.expectedVersion === 0 && context.reviewReferences.length === 1;
    case "reopen": {
      const decision = context.decisionReferences[0];
      return (
        context.expectedVersion !== 0 &&
        decision !== undefined &&
        context.object.kind === "decision" &&
        decision.decisionId === context.object.id &&
        Number(decision.revision.version) === Number(context.expectedVersion)
      );
    }
  }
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
    !validPriorTransitionReference(context, payload)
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

export const marketingAuditCanonicalSchemaHandler: MarketingAuditCanonicalSchemaHandler = {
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
    if (sameSchema(context.schema, MARKETING_REVIEW_TRANSITION_SCHEMA)) {
      return decodeReviewPayload(payload).pipe(
        Effect.as([]),
        Effect.mapError(() => validationFailure("projection_fact_invalid", context)),
      );
    }
    if (sameSchema(context.schema, MARKETING_APPROVAL_TRANSITION_SCHEMA)) {
      return decodeApprovalPayload(payload).pipe(
        Effect.as([]),
        Effect.mapError(() => validationFailure("projection_fact_invalid", context)),
      );
    }
    return Effect.fail(validationFailure("schema_reference_unregistered", context));
  },
};
