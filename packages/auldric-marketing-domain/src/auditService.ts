import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  MARKETING_APPROVAL_TRANSITION_SCHEMA,
  MARKETING_REVIEW_TRANSITION_SCHEMA,
} from "./auditCanonicalRegistry.ts";
import type {
  MarketingCanonicalKey,
  MarketingCanonicalRecord,
  MarketingCanonicalScope,
  MarketingDecisionRevisionReference,
  MarketingExpectedVersion,
  MarketingReviewRevisionReference,
  MarketingSourceLineageReference,
} from "./canonical.ts";
import type {
  MarketingCanonicalStore,
  MarketingCanonicalStoreErrorType,
} from "./canonicalStore.ts";
import type {
  MarketingDecisionId,
  MarketingIdempotencyKey,
  MarketingReviewId,
  MarketingWorkspaceRole,
  MarketingWorkspaceSelection,
} from "./identity.ts";
import {
  type MarketingApprovalAction,
  MarketingApprovalTransitionPayload,
  type MarketingApprovalTransitionReceipt,
  type MarketingArtifactRevisionSubject,
  type MarketingAuditTransitionPayload,
  type MarketingAuditTransitionReceipt,
  type MarketingAuditTransitionReference,
  MarketingAuditValidationError,
  type MarketingReviewAction,
  type MarketingReviewState,
  MarketingReviewTransitionPayload,
  type MarketingReviewTransitionReceipt,
  normalizeMarketingAuditRationale,
} from "./provenance.ts";
import {
  marketingWorkspaceRoleAllowsAuditCapacity,
  resolveMarketingReviewTransition,
} from "./reviewPolicy.ts";

export type MarketingAuditServiceError =
  | MarketingCanonicalStoreErrorType
  | MarketingAuditValidationError;

interface MarketingAuditWriteInput<RequestAuthority> {
  readonly requestAuthority: RequestAuthority;
  readonly selection: MarketingWorkspaceSelection;
  readonly canonicalKey: MarketingCanonicalKey;
  readonly expectedVersion: MarketingExpectedVersion;
  readonly idempotencyKey: MarketingIdempotencyKey;
  readonly subject: MarketingArtifactRevisionSubject;
  readonly previousTransition?: MarketingAuditTransitionReference;
  readonly rationale: string;
  readonly sourceLineage?: ReadonlyArray<MarketingSourceLineageReference>;
  readonly scope?: MarketingCanonicalScope;
}

export interface RecordMarketingReviewTransitionInput<
  RequestAuthority,
> extends MarketingAuditWriteInput<RequestAuthority> {
  readonly reviewId: MarketingReviewId;
  readonly action: MarketingReviewAction;
}

export interface RecordMarketingApprovalTransitionInput<
  RequestAuthority,
> extends MarketingAuditWriteInput<RequestAuthority> {
  readonly decisionId: MarketingDecisionId;
  readonly action: MarketingApprovalAction;
}

export interface MarketingAuditService<RequestAuthority> {
  readonly recordReviewTransition: (
    input: RecordMarketingReviewTransitionInput<RequestAuthority>,
  ) => Effect.Effect<MarketingReviewTransitionReceipt, MarketingAuditServiceError>;
  readonly recordApprovalTransition: (
    input: RecordMarketingApprovalTransitionInput<RequestAuthority>,
  ) => Effect.Effect<MarketingApprovalTransitionReceipt, MarketingAuditServiceError>;
}

function auditFailure(
  reason: MarketingAuditValidationError["reason"],
  action?: MarketingReviewAction | MarketingApprovalAction,
): MarketingAuditValidationError {
  return new MarketingAuditValidationError({
    reason,
    ...(action === undefined ? {} : { action }),
  });
}

function sameRevision(
  record: MarketingCanonicalRecord,
  revision: { readonly revisionId: string; readonly version: number },
): boolean {
  return record.revisionId === revision.revisionId && record.version === revision.version;
}

function exactTransitionObject(reference: MarketingAuditTransitionReference) {
  return reference.kind === "review"
    ? { kind: "review" as const, id: reference.reference.reviewId }
    : { kind: "decision" as const, id: reference.reference.decisionId };
}

function exactTransitionRevision(reference: MarketingAuditTransitionReference) {
  return reference.reference.revision;
}

const decodeReviewPayload = Schema.decodeUnknownSync(MarketingReviewTransitionPayload);
const decodeApprovalPayload = Schema.decodeUnknownSync(MarketingApprovalTransitionPayload);
const isAuditValidationError = Schema.is(MarketingAuditValidationError);

function transitionPayloadFromRecord(
  record: MarketingCanonicalRecord,
): MarketingAuditTransitionPayload {
  try {
    if (
      record.object.kind === "review" &&
      record.schema.key === MARKETING_REVIEW_TRANSITION_SCHEMA.key &&
      record.schema.version === MARKETING_REVIEW_TRANSITION_SCHEMA.version
    ) {
      return decodeReviewPayload(record.payload);
    }
    if (
      record.object.kind === "decision" &&
      record.schema.key === MARKETING_APPROVAL_TRANSITION_SCHEMA.key &&
      record.schema.version === MARKETING_APPROVAL_TRANSITION_SCHEMA.version
    ) {
      return decodeApprovalPayload(record.payload);
    }
  } catch {
    // The typed audit error below is intentionally narrower than an Effect parse error.
  }
  throw auditFailure("transition_payload_invalid");
}

function subjectMatches(
  left: MarketingArtifactRevisionSubject,
  right: MarketingArtifactRevisionSubject,
): boolean {
  return (
    left.artifactId === right.artifactId &&
    left.revision.revisionId === right.revision.revisionId &&
    left.revision.version === right.revision.version
  );
}

function transitionReferences(reference: MarketingAuditTransitionReference | undefined): {
  readonly reviewReferences: ReadonlyArray<MarketingReviewRevisionReference>;
  readonly decisionReferences: ReadonlyArray<MarketingDecisionRevisionReference>;
} {
  if (reference === undefined) return { reviewReferences: [], decisionReferences: [] };
  return reference.kind === "review"
    ? { reviewReferences: [reference.reference], decisionReferences: [] }
    : { reviewReferences: [], decisionReferences: [reference.reference] };
}

function currentRole(role: string): MarketingWorkspaceRole | undefined {
  switch (role) {
    case "viewer":
    case "editor":
    case "reviewer":
    case "approver":
      return role;
    case "legacy-unrecorded":
      return undefined;
  }
}

function assertTargetContinuity(
  input:
    | RecordMarketingReviewTransitionInput<unknown>
    | RecordMarketingApprovalTransitionInput<unknown>,
): void {
  const previous = input.previousTransition;
  if (input.action === "request-review") {
    if (input.expectedVersion !== 0 || previous !== undefined) {
      throw auditFailure("invalid_transition", input.action);
    }
    return;
  }
  if (previous === undefined) {
    throw auditFailure("transition_reference_required", input.action);
  }
  switch (input.action) {
    case "request-changes":
    case "complete-review":
      if (input.expectedVersion === 0) {
        throw auditFailure("invalid_transition", input.action);
      }
      if (
        previous.kind === "review" &&
        (previous.reference.reviewId !== input.reviewId ||
          Number(previous.reference.revision.version) !== Number(input.expectedVersion))
      ) {
        throw auditFailure("transition_reference_stale", input.action);
      }
      return;
    case "approve":
    case "reject":
      if (input.expectedVersion !== 0 || previous.kind !== "review") {
        throw auditFailure("invalid_transition", input.action);
      }
      return;
    case "reopen":
      if (
        input.expectedVersion === 0 ||
        previous.kind !== "decision" ||
        previous.reference.decisionId !== input.decisionId ||
        Number(previous.reference.revision.version) !== Number(input.expectedVersion)
      ) {
        throw auditFailure("transition_reference_stale", input.action);
      }
      return;
  }
}

function transitionReceiptFromRecord(
  record: MarketingCanonicalRecord,
): MarketingAuditTransitionReceipt {
  const payload = transitionPayloadFromRecord(record);
  const role = currentRole(record.actorRole);
  if (
    role === undefined ||
    !marketingWorkspaceRoleAllowsAuditCapacity(role, payload.capacity) ||
    record.artifactReferences.length !== 1 ||
    !subjectMatches(record.artifactReferences[0]!, payload.subject)
  ) {
    throw auditFailure("canonical_record_attribution_invalid", payload.action);
  }
  const common = {
    subject: payload.subject,
    rationale: payload.rationale,
    sourceLineage: record.sourceLineage,
    actorId: record.actorId,
    actorRole: record.actorRole,
    occurredAt: record.updatedAt,
  };
  if (payload.kind === "review-transition") {
    if (record.object.kind !== "review") {
      throw auditFailure("canonical_record_kind_mismatch", payload.action);
    }
    return {
      ...common,
      kind: payload.kind,
      capacity: payload.capacity,
      review: {
        reviewId: record.object.id,
        revision: { revisionId: record.revisionId, version: record.version },
      },
      action: payload.action,
      beforeState: payload.beforeState,
      afterState: payload.afterState,
    };
  }
  if (record.object.kind !== "decision") {
    throw auditFailure("canonical_record_kind_mismatch", payload.action);
  }
  return {
    ...common,
    kind: payload.kind,
    capacity: payload.capacity,
    decision: {
      decisionId: record.object.id,
      revision: { revisionId: record.revisionId, version: record.version },
    },
    action: payload.action,
    beforeState: payload.beforeState,
    afterState: payload.afterState,
  };
}

function makePayload(
  action: MarketingReviewAction | MarketingApprovalAction,
  beforeState: MarketingReviewState,
  subject: MarketingArtifactRevisionSubject,
  rationale: ReturnType<typeof normalizeMarketingAuditRationale>,
): MarketingAuditTransitionPayload {
  resolveMarketingReviewTransition(action, beforeState);
  const common = {
    format: "auldric-marketing-audit-v1" as const,
    subject,
    rationale,
  };
  switch (action) {
    case "request-review":
      return {
        ...common,
        kind: "review-transition",
        action,
        capacity: "author",
        beforeState: "draft",
        afterState: "in-review",
      };
    case "request-changes":
      return {
        ...common,
        kind: "review-transition",
        action,
        capacity: "reviewer",
        beforeState: "in-review",
        afterState: "changes-requested",
      };
    case "complete-review":
      return {
        ...common,
        kind: "review-transition",
        action,
        capacity: "reviewer",
        beforeState: "in-review",
        afterState: "reviewed",
      };
    case "approve":
      return {
        ...common,
        kind: "approval-transition",
        action,
        capacity: "approver",
        beforeState: "reviewed",
        afterState: "approved",
      };
    case "reject":
      return {
        ...common,
        kind: "approval-transition",
        action,
        capacity: "approver",
        beforeState: "reviewed",
        afterState: "rejected",
      };
    case "reopen": {
      if (beforeState !== "approved" && beforeState !== "rejected") {
        throw auditFailure("invalid_transition", action);
      }
      return {
        ...common,
        kind: "approval-transition",
        action,
        capacity: "approver",
        beforeState,
        afterState: "in-review",
      };
    }
  }
}

export function makeMarketingAuditService<RequestAuthority>(config: {
  readonly canonicalStore: MarketingCanonicalStore<RequestAuthority>;
}): MarketingAuditService<RequestAuthority> {
  const readExactArtifact = (input: MarketingAuditWriteInput<RequestAuthority>) =>
    config.canonicalStore
      .listRevisions({
        requestAuthority: input.requestAuthority,
        selection: input.selection,
        object: { kind: "artifact", id: input.subject.artifactId },
      })
      .pipe(
        Effect.flatMap((records) =>
          records.some((record) => sameRevision(record, input.subject.revision))
            ? Effect.void
            : Effect.fail(auditFailure("transition_subject_mismatch")),
        ),
      );

  const readPriorTransition = (
    input: MarketingAuditWriteInput<RequestAuthority> & {
      readonly action: MarketingReviewAction | MarketingApprovalAction;
    },
  ) => {
    if (input.action === "request-review") {
      return input.previousTransition === undefined
        ? Effect.succeed("draft" as const)
        : Effect.fail(auditFailure("transition_reference_unexpected", input.action));
    }
    if (input.previousTransition === undefined) {
      return Effect.fail(auditFailure("transition_reference_required", input.action));
    }
    const previousTransition = input.previousTransition;
    return config.canonicalStore
      .listRevisions({
        requestAuthority: input.requestAuthority,
        selection: input.selection,
        object: exactTransitionObject(previousTransition),
      })
      .pipe(
        Effect.flatMap((records) => {
          const record = records.find((candidate) =>
            sameRevision(candidate, exactTransitionRevision(previousTransition)),
          );
          if (record === undefined) {
            return Effect.fail(auditFailure("transition_reference_stale", input.action));
          }
          return Effect.try({
            try: () => {
              const payload = transitionPayloadFromRecord(record);
              if (!subjectMatches(payload.subject, input.subject)) {
                throw auditFailure("transition_subject_mismatch", input.action);
              }
              return payload.afterState;
            },
            catch: (cause) =>
              isAuditValidationError(cause)
                ? cause
                : auditFailure("transition_payload_invalid", input.action),
          });
        }),
      );
  };

  const prepare = Effect.fn("MarketingAuditService.prepare")(function* (
    input:
      | RecordMarketingReviewTransitionInput<RequestAuthority>
      | RecordMarketingApprovalTransitionInput<RequestAuthority>,
  ) {
    const rationale = yield* Effect.try({
      try: () => normalizeMarketingAuditRationale(input.rationale),
      catch: () => auditFailure("invalid_rationale", input.action),
    });
    yield* Effect.try({
      try: () => assertTargetContinuity(input),
      catch: (cause) =>
        isAuditValidationError(cause) ? cause : auditFailure("invalid_transition", input.action),
    });
    yield* readExactArtifact(input);
    const beforeState = yield* readPriorTransition(input);
    return {
      rationale,
      payload: makePayload(input.action, beforeState, input.subject, rationale),
      references: transitionReferences(input.previousTransition),
    };
  });

  const recordReviewTransition: MarketingAuditService<RequestAuthority>["recordReviewTransition"] =
    (input) =>
      Effect.gen(function* () {
        const prepared = yield* prepare(input);
        const record = yield* config.canonicalStore.write({
          requestAuthority: input.requestAuthority,
          selection: input.selection,
          object: { kind: "review", id: input.reviewId },
          canonicalKey: input.canonicalKey,
          expectedVersion: input.expectedVersion,
          idempotencyKey: input.idempotencyKey,
          schema: MARKETING_REVIEW_TRANSITION_SCHEMA,
          ...(input.scope === undefined ? {} : { scope: input.scope }),
          payload: prepared.payload,
          ...(input.sourceLineage === undefined ? {} : { sourceLineage: input.sourceLineage }),
          artifactReferences: [input.subject],
          reviewReferences: prepared.references.reviewReferences,
          decisionReferences: prepared.references.decisionReferences,
        });
        const receipt = yield* Effect.try({
          try: () => transitionReceiptFromRecord(record),
          catch: (cause) =>
            isAuditValidationError(cause)
              ? cause
              : auditFailure("canonical_record_attribution_invalid", input.action),
        });
        if (receipt.kind !== "review-transition") {
          return yield* auditFailure("canonical_record_kind_mismatch", input.action);
        }
        return receipt;
      });

  const recordApprovalTransition: MarketingAuditService<RequestAuthority>["recordApprovalTransition"] =
    (input) =>
      Effect.gen(function* () {
        const prepared = yield* prepare(input);
        const record = yield* config.canonicalStore.write({
          requestAuthority: input.requestAuthority,
          selection: input.selection,
          object: { kind: "decision", id: input.decisionId },
          canonicalKey: input.canonicalKey,
          expectedVersion: input.expectedVersion,
          idempotencyKey: input.idempotencyKey,
          schema: MARKETING_APPROVAL_TRANSITION_SCHEMA,
          ...(input.scope === undefined ? {} : { scope: input.scope }),
          payload: prepared.payload,
          ...(input.sourceLineage === undefined ? {} : { sourceLineage: input.sourceLineage }),
          artifactReferences: [input.subject],
          reviewReferences: prepared.references.reviewReferences,
          decisionReferences: prepared.references.decisionReferences,
        });
        const receipt = yield* Effect.try({
          try: () => transitionReceiptFromRecord(record),
          catch: (cause) =>
            isAuditValidationError(cause)
              ? cause
              : auditFailure("canonical_record_attribution_invalid", input.action),
        });
        if (receipt.kind !== "approval-transition") {
          return yield* auditFailure("canonical_record_kind_mismatch", input.action);
        }
        return receipt;
      });

  return { recordReviewTransition, recordApprovalTransition };
}
