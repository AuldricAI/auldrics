import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  MARKETING_APPROVAL_TRANSITION_SCHEMA,
  MARKETING_REVIEW_TRANSITION_SCHEMA,
  marketingAuditCanonicalSchemaHandler,
} from "./auditCanonicalRegistry.ts";
import {
  MarketingCanonicalKey,
  MarketingExpectedVersion,
  MarketingCanonicalVersion,
  type MarketingCanonicalSchemaReference,
} from "./canonical.ts";
import type { MarketingCanonicalRegistryWriteContext } from "./canonicalStore.ts";
import {
  MarketingArtifactId,
  MarketingCanonicalRevisionId,
  MarketingDecisionId,
  MarketingReviewId,
} from "./identity.ts";

function uuid(suffix: number): string {
  return `923e4567-e89b-42d3-a456-${String(suffix).padStart(12, "0")}`;
}

const subject = {
  artifactId: MarketingArtifactId.make(`mart_${uuid(1)}`),
  revision: {
    revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(2)}`),
    version: MarketingCanonicalVersion.make(1),
  },
};

function context(
  kind: "review" | "decision",
  schema: MarketingCanonicalSchemaReference,
): MarketingCanonicalRegistryWriteContext {
  return {
    object:
      kind === "review"
        ? { kind, id: MarketingReviewId.make(`mrev_${uuid(3)}`) }
        : { kind, id: MarketingDecisionId.make(`mdec_${uuid(4)}`) },
    canonicalKey: MarketingCanonicalKey.make(
      kind === "review" ? "audit/review/launch" : "audit/approval/launch",
    ),
    expectedVersion: MarketingExpectedVersion.make(0),
    schema,
    scope: {},
    sourceLineage: [],
    artifactReferences: [subject],
    reviewReferences: [],
    decisionReferences: [],
  };
}

describe("Marketing audit canonical schema handler", () => {
  it.effect("normalizes a valid author transition and strips caller attribution fields", () =>
    Effect.gen(function* () {
      const result = yield* marketingAuditCanonicalSchemaHandler.validatePayload(
        context("review", MARKETING_REVIEW_TRANSITION_SCHEMA),
        {
          format: "auldric-marketing-audit-v1",
          kind: "review-transition",
          action: "request-review",
          capacity: "author",
          beforeState: "draft",
          afterState: "in-review",
          subject,
          rationale: "  Cafe\u0301\rwhy  ",
          actorId: "caller-controlled",
          actorRole: "approver",
          occurredAt: "1900-01-01T00:00:00.000Z",
        },
      );
      assert.deepEqual(result, {
        format: "auldric-marketing-audit-v1",
        kind: "review-transition",
        action: "request-review",
        capacity: "author",
        beforeState: "draft",
        afterState: "in-review",
        subject,
        rationale: "Café\nwhy",
      });
      assert.deepEqual(
        yield* marketingAuditCanonicalSchemaHandler.projectFacts(
          context("review", MARKETING_REVIEW_TRANSITION_SCHEMA),
          result,
        ),
        [],
      );
    }),
  );

  it.effect(
    "rejects wrong subjects, object kinds, state/action pairs, and unregistered versions",
    () =>
      Effect.gen(function* () {
        const payload = {
          format: "auldric-marketing-audit-v1",
          kind: "review-transition",
          action: "request-review",
          capacity: "author",
          beforeState: "draft",
          afterState: "in-review",
          subject,
          rationale: "Ready for review",
        } as const;
        const wrongSubject = {
          ...context("review", MARKETING_REVIEW_TRANSITION_SCHEMA),
          artifactReferences: [],
        };
        const subjectFailure = yield* Effect.result(
          marketingAuditCanonicalSchemaHandler.validatePayload(wrongSubject, payload),
        );
        assert.equal(subjectFailure._tag, "Failure");
        if (subjectFailure._tag === "Failure") {
          assert.equal(subjectFailure.failure.reason, "schema_reference_incompatible");
        }

        const kindFailure = yield* Effect.result(
          marketingAuditCanonicalSchemaHandler.validatePayload(
            context("decision", MARKETING_REVIEW_TRANSITION_SCHEMA),
            payload,
          ),
        );
        assert.equal(kindFailure._tag, "Failure");

        const stateFailure = yield* Effect.result(
          marketingAuditCanonicalSchemaHandler.validatePayload(
            context("review", MARKETING_REVIEW_TRANSITION_SCHEMA),
            { ...payload, afterState: "approved" },
          ),
        );
        assert.equal(stateFailure._tag, "Failure");

        const versionFailure = yield* Effect.result(
          marketingAuditCanonicalSchemaHandler.validatePayload(
            context("review", {
              ...MARKETING_REVIEW_TRANSITION_SCHEMA,
              version: MarketingCanonicalVersion.make(2),
            }),
            payload,
          ),
        );
        assert.equal(versionFailure._tag, "Failure");
        if (versionFailure._tag === "Failure") {
          assert.equal(versionFailure.failure.reason, "schema_reference_unregistered");
        }
      }),
  );

  it.effect("requires one exact preceding transition for approval and reopen payloads", () =>
    Effect.gen(function* () {
      const approvalContext = context("decision", MARKETING_APPROVAL_TRANSITION_SCHEMA);
      const approval = {
        format: "auldric-marketing-audit-v1",
        kind: "approval-transition",
        action: "approve",
        capacity: "approver",
        beforeState: "reviewed",
        afterState: "approved",
        subject,
        rationale: "Evidence is sufficient",
      } as const;
      assert.equal(
        (yield* Effect.result(
          marketingAuditCanonicalSchemaHandler.validatePayload(approvalContext, approval),
        ))._tag,
        "Failure",
      );
      const reviewReference = {
        reviewId: MarketingReviewId.make(`mrev_${uuid(5)}`),
        revision: {
          revisionId: MarketingCanonicalRevisionId.make(`mcrv_${uuid(6)}`),
          version: MarketingCanonicalVersion.make(2),
        },
      };
      assert.equal(
        (yield* Effect.result(
          marketingAuditCanonicalSchemaHandler.validatePayload(
            { ...approvalContext, reviewReferences: [reviewReference] },
            approval,
          ),
        ))._tag,
        "Success",
      );
    }),
  );
});
