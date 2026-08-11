import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  MarketingArtifactRevisionReference,
  type MarketingCanonicalRecord,
  MarketingCanonicalRevisionReference,
  MarketingDecisionRevisionReference,
  MarketingReviewRevisionReference,
  MarketingSourceLineageReference,
} from "./canonical.ts";
import {
  MarketingActorId,
  MarketingRoleAtAction,
  MarketingWorkspaceSelection,
} from "./identity.ts";

export const MarketingReviewState = Schema.Literals([
  "draft",
  "in-review",
  "changes-requested",
  "reviewed",
  "approved",
  "rejected",
]);
export type MarketingReviewState = typeof MarketingReviewState.Type;

export const MarketingReviewAction = Schema.Literals([
  "request-review",
  "request-changes",
  "complete-review",
]);
export type MarketingReviewAction = typeof MarketingReviewAction.Type;

export const MarketingApprovalAction = Schema.Literals(["approve", "reject", "reopen"]);
export type MarketingApprovalAction = typeof MarketingApprovalAction.Type;

export const MarketingAuditAction = Schema.Union([MarketingReviewAction, MarketingApprovalAction]);
export type MarketingAuditAction = typeof MarketingAuditAction.Type;

export const MarketingAuditCapacity = Schema.Literals(["author", "reviewer", "approver"]);
export type MarketingAuditCapacity = typeof MarketingAuditCapacity.Type;

export const MarketingAuditRationale = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isNonEmpty(),
  Schema.isMaxLength(4_000),
).pipe(Schema.brand("MarketingAuditRationale"));
export type MarketingAuditRationale = typeof MarketingAuditRationale.Type;

const decodeRationale = Schema.decodeUnknownSync(MarketingAuditRationale);

export function normalizeMarketingAuditRationale(value: string): MarketingAuditRationale {
  return decodeRationale(
    value.replaceAll("\r\n", "\n").replaceAll("\r", "\n").normalize("NFC").trim(),
  );
}

export const MarketingArtifactRevisionSubject = MarketingArtifactRevisionReference;
export type MarketingArtifactRevisionSubject = typeof MarketingArtifactRevisionSubject.Type;

const TransitionCommon = {
  format: Schema.Literal("auldric-marketing-audit-v1"),
  subject: MarketingArtifactRevisionSubject,
  rationale: MarketingAuditRationale,
};

export const MarketingReviewTransitionPayload = Schema.Union([
  Schema.Struct({
    ...TransitionCommon,
    kind: Schema.Literal("review-transition"),
    action: Schema.Literal("request-review"),
    capacity: Schema.Literal("author"),
    beforeState: Schema.Literal("draft"),
    afterState: Schema.Literal("in-review"),
  }),
  Schema.Struct({
    ...TransitionCommon,
    kind: Schema.Literal("review-transition"),
    action: Schema.Literal("request-changes"),
    capacity: Schema.Literal("reviewer"),
    beforeState: Schema.Literal("in-review"),
    afterState: Schema.Literal("changes-requested"),
  }),
  Schema.Struct({
    ...TransitionCommon,
    kind: Schema.Literal("review-transition"),
    action: Schema.Literal("complete-review"),
    capacity: Schema.Literal("reviewer"),
    beforeState: Schema.Literal("in-review"),
    afterState: Schema.Literal("reviewed"),
  }),
]);
export type MarketingReviewTransitionPayload = typeof MarketingReviewTransitionPayload.Type;

export const MarketingApprovalTransitionPayload = Schema.Union([
  Schema.Struct({
    ...TransitionCommon,
    kind: Schema.Literal("approval-transition"),
    action: Schema.Literal("approve"),
    capacity: Schema.Literal("approver"),
    beforeState: Schema.Literal("reviewed"),
    afterState: Schema.Literal("approved"),
  }),
  Schema.Struct({
    ...TransitionCommon,
    kind: Schema.Literal("approval-transition"),
    action: Schema.Literal("reject"),
    capacity: Schema.Literal("approver"),
    beforeState: Schema.Literal("reviewed"),
    afterState: Schema.Literal("rejected"),
  }),
  Schema.Struct({
    ...TransitionCommon,
    kind: Schema.Literal("approval-transition"),
    action: Schema.Literal("reopen"),
    capacity: Schema.Literal("approver"),
    beforeState: Schema.Literals(["approved", "rejected"]),
    afterState: Schema.Literal("in-review"),
  }),
]);
export type MarketingApprovalTransitionPayload = typeof MarketingApprovalTransitionPayload.Type;

export const MarketingAuditTransitionPayload = Schema.Union([
  MarketingReviewTransitionPayload,
  MarketingApprovalTransitionPayload,
]);
export type MarketingAuditTransitionPayload = typeof MarketingAuditTransitionPayload.Type;

export const MarketingAuditTransitionReference = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("review"), reference: MarketingReviewRevisionReference }),
  Schema.Struct({
    kind: Schema.Literal("decision"),
    reference: MarketingDecisionRevisionReference,
  }),
]);
export type MarketingAuditTransitionReference = typeof MarketingAuditTransitionReference.Type;

export const MarketingAuditValidationReason = Schema.Literals([
  "invalid_rationale",
  "invalid_transition",
  "capacity_denied",
  "transition_reference_required",
  "transition_reference_unexpected",
  "transition_reference_stale",
  "transition_subject_mismatch",
  "transition_payload_invalid",
  "canonical_record_kind_mismatch",
  "canonical_record_attribution_invalid",
]);
export type MarketingAuditValidationReason = typeof MarketingAuditValidationReason.Type;

export class MarketingAuditValidationError extends Schema.TaggedErrorClass<MarketingAuditValidationError>()(
  "MarketingAuditValidationError",
  {
    reason: MarketingAuditValidationReason,
    action: Schema.optionalKey(MarketingAuditAction),
  },
) {
  override get message(): string {
    return "Marketing provenance or review transition failed strict validation.";
  }
}

export interface MarketingActorAtAction {
  readonly actorId: MarketingActorId;
  readonly actorRole: MarketingRoleAtAction;
  readonly occurredAt: DateTime.Utc;
}

export interface MarketingArtifactAuthorshipReceipt extends MarketingActorAtAction {
  readonly kind: "artifact-authorship";
  readonly capacity: "author";
  readonly subject: MarketingArtifactRevisionSubject;
}

interface MarketingTransitionReceiptCommon extends MarketingActorAtAction {
  readonly subject: MarketingArtifactRevisionSubject;
  readonly rationale: MarketingAuditRationale;
  readonly sourceLineage: ReadonlyArray<MarketingSourceLineageReference>;
}

export interface MarketingReviewTransitionReceipt extends MarketingTransitionReceiptCommon {
  readonly kind: "review-transition";
  readonly capacity: "author" | "reviewer";
  readonly review: MarketingReviewRevisionReference;
  readonly action: MarketingReviewAction;
  readonly beforeState: "draft" | "in-review";
  readonly afterState: "in-review" | "changes-requested" | "reviewed";
}

export interface MarketingApprovalTransitionReceipt extends MarketingTransitionReceiptCommon {
  readonly kind: "approval-transition";
  readonly capacity: "approver";
  readonly decision: MarketingDecisionRevisionReference;
  readonly action: MarketingApprovalAction;
  readonly beforeState: "reviewed" | "approved" | "rejected";
  readonly afterState: "approved" | "rejected" | "in-review";
}

export type MarketingAuditTransitionReceipt =
  | MarketingReviewTransitionReceipt
  | MarketingApprovalTransitionReceipt;

export interface MarketingDecisionProvenanceReceipt extends MarketingActorAtAction {
  readonly kind: "decision-provenance";
  readonly capacity: "approver";
  readonly decision: MarketingDecisionRevisionReference;
  readonly approvalProof: "verified" | "historical-only";
}

function revisionReference(record: MarketingCanonicalRecord) {
  return {
    revisionId: record.revisionId,
    version: record.version,
  } satisfies MarketingCanonicalRevisionReference;
}

function actorAtAction(record: MarketingCanonicalRecord): MarketingActorAtAction {
  return {
    actorId: record.actorId,
    actorRole: record.actorRole,
    occurredAt: record.updatedAt,
  };
}

export function projectMarketingArtifactAuthorship(
  record: MarketingCanonicalRecord,
): MarketingArtifactAuthorshipReceipt {
  if (record.object.kind !== "artifact") {
    throw new MarketingAuditValidationError({ reason: "canonical_record_kind_mismatch" });
  }
  return {
    kind: "artifact-authorship",
    capacity: "author",
    subject: { artifactId: record.object.id, revision: revisionReference(record) },
    ...actorAtAction(record),
  };
}

export function projectMarketingDecisionProvenance(
  record: MarketingCanonicalRecord,
): MarketingDecisionProvenanceReceipt {
  if (record.object.kind !== "decision") {
    throw new MarketingAuditValidationError({ reason: "canonical_record_kind_mismatch" });
  }
  return {
    kind: "decision-provenance",
    capacity: "approver",
    decision: { decisionId: record.object.id, revision: revisionReference(record) },
    approvalProof: record.actorRole === "approver" ? "verified" : "historical-only",
    ...actorAtAction(record),
  };
}

export type MarketingCurrentMemberDisplay =
  | { readonly state: "current"; readonly label: string }
  | { readonly state: "revoked" | "deleted" | "unavailable" };

export interface MarketingHistoricalActorDisplay extends MarketingActorAtAction {
  readonly label: string;
  readonly membership: "current" | "former-or-unavailable";
  readonly approvalProof: "eligible" | "historical-only";
}

export interface MarketingHistoricalActorDisplayResolver<RequestAuthority, E = never> {
  readonly resolveCurrentMember: (input: {
    readonly requestAuthority: RequestAuthority;
    readonly selection: MarketingWorkspaceSelection;
    readonly actorId: MarketingActorId;
  }) => Effect.Effect<MarketingCurrentMemberDisplay, E>;
}

export function makeMarketingHistoricalActorDisplay<RequestAuthority, E>(
  resolver: MarketingHistoricalActorDisplayResolver<RequestAuthority, E>,
) {
  return (input: {
    readonly requestAuthority: RequestAuthority;
    readonly selection: MarketingWorkspaceSelection;
    readonly provenance: MarketingActorAtAction;
  }): Effect.Effect<MarketingHistoricalActorDisplay, E> =>
    resolver
      .resolveCurrentMember({
        requestAuthority: input.requestAuthority,
        selection: input.selection,
        actorId: input.provenance.actorId,
      })
      .pipe(
        Effect.map((member) => ({
          ...input.provenance,
          label:
            member.state === "current" && member.label.trim().length > 0
              ? member.label.trim()
              : "Former or unavailable teammate",
          membership: member.state === "current" ? "current" : "former-or-unavailable",
          approvalProof:
            input.provenance.actorRole === "legacy-unrecorded" ? "historical-only" : "eligible",
        })),
      );
}
