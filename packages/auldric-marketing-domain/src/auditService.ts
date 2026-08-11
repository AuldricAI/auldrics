import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  markMarketingAuditCanonicalWrite,
  type MarketingAuditCanonicalWritePlan,
} from "./auditCanonicalAccess.ts";
import {
  MARKETING_APPROVAL_TRANSITION_SCHEMA,
  MARKETING_REVIEW_TRANSITION_SCHEMA,
} from "./auditCanonicalRegistry.ts";
import type {
  MarketingCanonicalKey,
  MarketingCanonicalRecord,
  MarketingCanonicalRevisionReference,
  MarketingCanonicalScope,
  MarketingDecisionRevisionReference,
  MarketingExpectedVersion,
  MarketingReviewRevisionReference,
  MarketingSourceLineageReference,
} from "./canonical.ts";
import type {
  MarketingCanonicalStore,
  MarketingCanonicalStoreErrorType,
  WriteMarketingCanonicalObjectInput,
} from "./canonicalStore.ts";
import {
  MarketingAuditAggregateId,
  type MarketingDecisionId,
  type MarketingIdempotencyKey,
  type MarketingReviewId,
  type MarketingWorkspaceRole,
  type MarketingWorkspaceSelection,
} from "./identity.ts";
import {
  type MarketingApprovalAction,
  MarketingApprovalTransitionPayload,
  type MarketingApprovalTransitionReceipt,
  type MarketingArtifactAuthorshipReceipt,
  type MarketingArtifactRevisionSubject,
  MarketingAuditAggregateVersion,
  type MarketingAuditTransitionPayload,
  type MarketingAuditTransitionReceipt,
  type MarketingAuditTransitionReference,
  MarketingAuditValidationError,
  type MarketingDecisionProvenanceReceipt,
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
  /** The current subject, or the replacement subject for `resubmit`. */
  readonly subject: MarketingArtifactRevisionSubject;
  /** Required only for `resubmit`; it must match the preceding change request exactly. */
  readonly previousSubject?: MarketingArtifactRevisionSubject;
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
  readonly readArtifactAuthorship: (input: {
    readonly requestAuthority: RequestAuthority;
    readonly selection: MarketingWorkspaceSelection;
    readonly subject: MarketingArtifactRevisionSubject;
  }) => Effect.Effect<MarketingArtifactAuthorshipReceipt, MarketingAuditServiceError>;
  readonly readDecisionProvenance: (input: {
    readonly requestAuthority: RequestAuthority;
    readonly selection: MarketingWorkspaceSelection;
    readonly decision: MarketingDecisionRevisionReference;
  }) => Effect.Effect<MarketingDecisionProvenanceReceipt, MarketingAuditServiceError>;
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

function revisionReference(record: MarketingCanonicalRecord): MarketingCanonicalRevisionReference {
  return { revisionId: record.revisionId, version: record.version };
}

function sameSubject(
  left: MarketingArtifactRevisionSubject,
  right: MarketingArtifactRevisionSubject,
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

function exactTransitionObject(reference: MarketingAuditTransitionReference) {
  return reference.kind === "review"
    ? { kind: "review" as const, id: reference.reference.reviewId }
    : { kind: "decision" as const, id: reference.reference.decisionId };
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
    // The typed domain failure below is intentionally narrower than an Effect parse error.
  }
  throw auditFailure("transition_payload_invalid");
}

function storedArtifactReferencesMatch(
  record: MarketingCanonicalRecord,
  payload: MarketingAuditTransitionPayload,
): boolean {
  if (payload.action === "resubmit") {
    return (
      record.artifactReferences.length === 2 &&
      sameSubject(record.artifactReferences[0]!, payload.previousSubject) &&
      sameSubject(record.artifactReferences[1]!, payload.subject)
    );
  }
  return (
    record.artifactReferences.length === 1 &&
    sameSubject(record.artifactReferences[0]!, payload.subject)
  );
}

function storedPredecessorMatches(
  record: MarketingCanonicalRecord,
  payload: MarketingAuditTransitionPayload,
): boolean {
  if (payload.action === "request-review") {
    return record.reviewReferences.length === 0 && record.decisionReferences.length === 0;
  }
  const stored = record.reviewReferences[0]
    ? ({ kind: "review", reference: record.reviewReferences[0] } as const)
    : record.decisionReferences[0]
      ? ({ kind: "decision", reference: record.decisionReferences[0] } as const)
      : undefined;
  return (
    record.reviewReferences.length + record.decisionReferences.length === 1 &&
    stored !== undefined &&
    sameTransitionReference(stored, payload.previousTransition)
  );
}

function transitionReceiptFromRecord(
  record: MarketingCanonicalRecord,
): MarketingAuditTransitionReceipt {
  const payload = transitionPayloadFromRecord(record);
  const role = currentRole(record.actorRole);
  if (
    role === undefined ||
    !marketingWorkspaceRoleAllowsAuditCapacity(role, payload.capacity) ||
    !storedArtifactReferencesMatch(record, payload) ||
    !storedPredecessorMatches(record, payload)
  ) {
    throw auditFailure("canonical_record_attribution_invalid", payload.action);
  }
  const common = {
    verification: "canonical-read-back" as const,
    aggregateId: payload.aggregateId,
    aggregateVersion: payload.aggregateVersion,
    subject: payload.subject,
    ...(payload.action === "resubmit" ? { previousSubject: payload.previousSubject } : {}),
    ...(payload.action === "request-review"
      ? {}
      : { previousTransition: payload.previousTransition }),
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
        revision: revisionReference(record),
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
      revision: revisionReference(record),
    },
    action: payload.action,
    beforeState: payload.beforeState,
    afterState: payload.afterState,
  };
}

function assertTargetContinuity(
  input:
    | RecordMarketingReviewTransitionInput<unknown>
    | RecordMarketingApprovalTransitionInput<unknown>,
): void {
  const previous = input.previousTransition;
  if (input.action === "request-review") {
    if (
      input.expectedVersion !== 0 ||
      previous !== undefined ||
      input.previousSubject !== undefined
    ) {
      throw auditFailure("invalid_transition", input.action);
    }
    return;
  }
  if (previous === undefined) {
    throw auditFailure("transition_reference_required", input.action);
  }
  if (input.action === "resubmit") {
    if (
      previous.kind !== "review" ||
      input.previousSubject === undefined ||
      sameSubject(input.previousSubject, input.subject) ||
      previous.reference.reviewId !== input.reviewId ||
      Number(previous.reference.revision.version) !== Number(input.expectedVersion)
    ) {
      throw auditFailure("invalid_transition", input.action);
    }
    return;
  }
  if (input.previousSubject !== undefined) {
    throw auditFailure("transition_subject_mismatch", input.action);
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
      if (previous.kind !== "review") {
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

function aggregateIdForInitialReview(reviewId: MarketingReviewId): MarketingAuditAggregateId {
  return MarketingAuditAggregateId.make(`maud_${reviewId.slice("mrev_".length)}`);
}

function makePayload(input: {
  readonly action: MarketingReviewAction | MarketingApprovalAction;
  readonly beforeState: MarketingReviewState;
  readonly aggregateId: MarketingAuditAggregateId;
  readonly aggregateVersion: ReturnType<typeof MarketingAuditAggregateVersion.make>;
  readonly subject: MarketingArtifactRevisionSubject;
  readonly previousSubject?: MarketingArtifactRevisionSubject;
  readonly previousTransition?: MarketingAuditTransitionReference;
  readonly rationale: ReturnType<typeof normalizeMarketingAuditRationale>;
}): MarketingAuditTransitionPayload {
  resolveMarketingReviewTransition(input.action, input.beforeState);
  const common = {
    format: "auldric-marketing-audit-v1" as const,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    subject: input.subject,
    rationale: input.rationale,
  };
  switch (input.action) {
    case "request-review":
      return {
        ...common,
        kind: "review-transition",
        action: input.action,
        capacity: "author",
        beforeState: "draft",
        afterState: "in-review",
      };
    case "request-changes":
      return {
        ...common,
        kind: "review-transition",
        action: input.action,
        capacity: "reviewer",
        beforeState: "in-review",
        afterState: "changes-requested",
        previousTransition: input.previousTransition!,
      };
    case "resubmit":
      return {
        ...common,
        kind: "review-transition",
        action: input.action,
        capacity: "author",
        beforeState: "changes-requested",
        afterState: "in-review",
        previousSubject: input.previousSubject!,
        previousTransition: input.previousTransition!,
      };
    case "complete-review":
      return {
        ...common,
        kind: "review-transition",
        action: input.action,
        capacity: "reviewer",
        beforeState: "in-review",
        afterState: "reviewed",
        previousTransition: input.previousTransition!,
      };
    case "approve":
      return {
        ...common,
        kind: "approval-transition",
        action: input.action,
        capacity: "approver",
        beforeState: "reviewed",
        afterState: "approved",
        previousTransition: input.previousTransition!,
      };
    case "reject":
      return {
        ...common,
        kind: "approval-transition",
        action: input.action,
        capacity: "approver",
        beforeState: "reviewed",
        afterState: "rejected",
        previousTransition: input.previousTransition!,
      };
    case "reopen":
      if (input.beforeState !== "approved" && input.beforeState !== "rejected") {
        throw auditFailure("invalid_transition", input.action);
      }
      return {
        ...common,
        kind: "approval-transition",
        action: input.action,
        capacity: "approver",
        beforeState: input.beforeState,
        afterState: "in-review",
        previousTransition: input.previousTransition!,
      };
  }
}

export function makeMarketingAuditService<RequestAuthority>(config: {
  readonly canonicalStore: MarketingCanonicalStore<RequestAuthority>;
}): MarketingAuditService<RequestAuthority> {
  const readExactArtifact = (
    requestAuthority: RequestAuthority,
    selection: MarketingWorkspaceSelection,
    subject: MarketingArtifactRevisionSubject,
  ) =>
    config.canonicalStore
      .readRevision({
        requestAuthority,
        selection,
        object: { kind: "artifact", id: subject.artifactId },
        revision: subject.revision,
      })
      .pipe(Effect.asVoid);

  const readPriorTransition = (
    input: MarketingAuditWriteInput<RequestAuthority> & {
      readonly action: MarketingReviewAction | MarketingApprovalAction;
    },
  ) => {
    if (input.action === "request-review") return Effect.void;
    if (input.previousTransition === undefined) {
      return Effect.fail(auditFailure("transition_reference_required", input.action));
    }
    const previousTransition = input.previousTransition;
    return config.canonicalStore
      .readRevision({
        requestAuthority: input.requestAuthority,
        selection: input.selection,
        object: exactTransitionObject(previousTransition),
        revision: previousTransition.reference.revision,
      })
      .pipe(
        Effect.flatMap((record) =>
          Effect.try({
            try: () => {
              const payload = transitionPayloadFromRecord(record);
              if (!storedArtifactReferencesMatch(record, payload)) {
                throw auditFailure("transition_payload_invalid", input.action);
              }
              if (input.action === "resubmit") {
                if (
                  payload.action !== "request-changes" ||
                  input.previousSubject === undefined ||
                  !sameSubject(payload.subject, input.previousSubject) ||
                  sameSubject(input.subject, input.previousSubject)
                ) {
                  throw auditFailure("transition_subject_mismatch", input.action);
                }
              } else if (!sameSubject(payload.subject, input.subject)) {
                throw auditFailure("transition_subject_mismatch", input.action);
              }
              return payload;
            },
            catch: (cause) =>
              isAuditValidationError(cause)
                ? cause
                : auditFailure("transition_payload_invalid", input.action),
          }),
        ),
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
    yield* readExactArtifact(input.requestAuthority, input.selection, input.subject);
    if (input.previousSubject !== undefined) {
      yield* readExactArtifact(input.requestAuthority, input.selection, input.previousSubject);
    }
    const previousPayload = yield* readPriorTransition(input);
    if (
      (input.action === "approve" || input.action === "reject") &&
      Number(input.expectedVersion) > 0
    ) {
      yield* Effect.try({
        try: () => {
          if (
            previousPayload === undefined ||
            !("previousTransition" in previousPayload) ||
            previousPayload.previousTransition.kind !== "decision" ||
            previousPayload.previousTransition.reference.decisionId !== input.decisionId ||
            Number(previousPayload.previousTransition.reference.revision.version) !==
              Number(input.expectedVersion)
          ) {
            throw auditFailure("invalid_transition", input.action);
          }
        },
        catch: (cause) =>
          isAuditValidationError(cause) ? cause : auditFailure("invalid_transition", input.action),
      });
    }
    const beforeState = previousPayload?.afterState ?? "draft";
    const aggregateId =
      previousPayload?.aggregateId ??
      aggregateIdForInitialReview(
        "reviewId" in input
          ? input.reviewId
          : (() => {
              throw auditFailure("invalid_transition", input.action);
            })(),
      );
    const expectedAggregateVersion = previousPayload?.aggregateVersion ?? 0;
    const aggregateVersion = MarketingAuditAggregateVersion.make(expectedAggregateVersion + 1);
    const payload = makePayload({
      action: input.action,
      beforeState,
      aggregateId,
      aggregateVersion,
      subject: input.subject,
      ...(input.previousSubject === undefined ? {} : { previousSubject: input.previousSubject }),
      ...(input.previousTransition === undefined
        ? {}
        : { previousTransition: input.previousTransition }),
      rationale,
    });
    return {
      payload,
      references: transitionReferences(input.previousTransition),
      artifactReferences:
        input.previousSubject === undefined
          ? [input.subject]
          : [input.previousSubject, input.subject],
      plan: {
        action: input.action,
        aggregateId,
        expectedAggregateVersion,
        beforeState,
        afterState: payload.afterState,
        subject: input.subject,
        ...(input.previousSubject === undefined ? {} : { previousSubject: input.previousSubject }),
        ...(input.previousTransition === undefined
          ? {}
          : { previousTransition: input.previousTransition }),
        object:
          "reviewId" in input
            ? ({ kind: "review", id: input.reviewId } as const)
            : ({ kind: "decision", id: input.decisionId } as const),
      } satisfies MarketingAuditCanonicalWritePlan,
    };
  });

  const recordReviewTransition: MarketingAuditService<RequestAuthority>["recordReviewTransition"] =
    (input) =>
      Effect.gen(function* () {
        const prepared = yield* prepare(input);
        const rawWrite = {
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
          artifactReferences: prepared.artifactReferences,
          reviewReferences: prepared.references.reviewReferences,
          decisionReferences: prepared.references.decisionReferences,
        } satisfies WriteMarketingCanonicalObjectInput<RequestAuthority>;
        const record = yield* config.canonicalStore.write(
          markMarketingAuditCanonicalWrite(rawWrite, prepared.plan),
        );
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
        const rawWrite = {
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
          artifactReferences: prepared.artifactReferences,
          reviewReferences: prepared.references.reviewReferences,
          decisionReferences: prepared.references.decisionReferences,
        } satisfies WriteMarketingCanonicalObjectInput<RequestAuthority>;
        const record = yield* config.canonicalStore.write(
          markMarketingAuditCanonicalWrite(rawWrite, prepared.plan),
        );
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

  const readArtifactAuthorship: MarketingAuditService<RequestAuthority>["readArtifactAuthorship"] =
    (input) =>
      config.canonicalStore
        .readRevision({
          requestAuthority: input.requestAuthority,
          selection: input.selection,
          object: { kind: "artifact", id: input.subject.artifactId },
          revision: input.subject.revision,
        })
        .pipe(
          Effect.flatMap((record) =>
            record.object.kind === "artifact"
              ? Effect.succeed({
                  kind: "artifact-authorship" as const,
                  capacity: "author" as const,
                  subject: input.subject,
                  verification: "canonical-read-back" as const,
                  actorId: record.actorId,
                  actorRole: record.actorRole,
                  occurredAt: record.updatedAt,
                })
              : Effect.fail(auditFailure("canonical_record_kind_mismatch")),
          ),
        );

  const readDecisionProvenance: MarketingAuditService<RequestAuthority>["readDecisionProvenance"] =
    (input) =>
      config.canonicalStore
        .readRevision({
          requestAuthority: input.requestAuthority,
          selection: input.selection,
          object: { kind: "decision", id: input.decision.decisionId },
          revision: input.decision.revision,
        })
        .pipe(
          Effect.flatMap((record) => {
            if (record.object.kind !== "decision") {
              return Effect.fail(auditFailure("canonical_record_kind_mismatch"));
            }
            const isVerifiedApproval = (() => {
              if (
                record.schema.key !== MARKETING_APPROVAL_TRANSITION_SCHEMA.key ||
                record.schema.version !== MARKETING_APPROVAL_TRANSITION_SCHEMA.version
              ) {
                return false;
              }
              try {
                return transitionPayloadFromRecord(record).action === "approve";
              } catch {
                return false;
              }
            })();
            return Effect.succeed({
              kind: "decision-provenance" as const,
              capacity: "approver" as const,
              decision: input.decision,
              approvalProof:
                record.actorRole === "legacy-unrecorded"
                  ? ("historical-only" as const)
                  : isVerifiedApproval && record.actorRole === "approver"
                    ? ("verified" as const)
                    : ("not-an-approval" as const),
              verification: "canonical-read-back" as const,
              actorId: record.actorId,
              actorRole: record.actorRole,
              occurredAt: record.updatedAt,
            });
          }),
        );

  return {
    recordReviewTransition,
    recordApprovalTransition,
    readArtifactAuthorship,
    readDecisionProvenance,
  };
}
