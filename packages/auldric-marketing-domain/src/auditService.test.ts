// @effect-diagnostics nodeBuiltinImport:off - integration proof uses disposable physical organization databases.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import {
  MARKETING_APPROVAL_TRANSITION_SCHEMA,
  MARKETING_REVIEW_TRANSITION_SCHEMA,
  marketingAuditCanonicalSchemaHandler,
} from "./auditCanonicalRegistry.ts";
import { makeMarketingAuditService } from "./auditService.ts";
import { makeMarketingRoleAuthorization } from "./authorization.ts";
import {
  MarketingCanonicalKey,
  MarketingCanonicalRegistryKey,
  MarketingCanonicalVersion,
  MarketingExpectedVersion,
} from "./canonical.ts";
import { MarketingActorResolutionError } from "./errors.ts";
import {
  MarketingCanonicalValidationError,
  MarketingCanonicalNotFoundError,
} from "./canonicalErrors.ts";
import { makeMarketingCanonicalStore, type MarketingCanonicalRegistry } from "./canonicalStore.ts";
import {
  MarketingArtifactId,
  MarketingDecisionId,
  MarketingIdempotencyKey,
  MarketingOrganizationId,
  MarketingProjectId,
  MarketingReviewId,
  MarketingSourceId,
  MarketingWorkspaceId,
  type MarketingWorkspaceRole,
  T3ActorIssuer,
  T3ActorSubject,
} from "./identity.ts";
import { projectMarketingArtifactAuthorship } from "./provenance.ts";
import {
  type MarketingAuthorizedActorIdentity,
  makeOrganizationWorkspaceStore,
  type MarketingWorkspacePermission,
} from "./workspaceStore.ts";

const roots: Array<string> = [];

afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

function root(): string {
  const value = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "auldric-audit-test-"));
  roots.push(value);
  return value;
}

function uuid(suffix: number): string {
  return `a23e4567-e89b-42d3-a456-${String(suffix).padStart(12, "0")}`;
}

interface TestAuthority {
  readonly _opaque: unique symbol;
}

interface Grant {
  readonly actor: MarketingAuthorizedActorIdentity;
  readonly invitedRole: MarketingWorkspaceRole;
  enabled: boolean;
  resolveBudget?: number;
}

const grants = new WeakMap<object, Grant>();

function authority(seed: number, invitedRole: MarketingWorkspaceRole): TestAuthority {
  const request = {} as TestAuthority;
  grants.set(request, {
    actor: {
      issuer: T3ActorIssuer.make("https://identity.t3.codes"),
      subject: T3ActorSubject.make(`audit-user-${seed}`),
    },
    invitedRole,
    enabled: true,
  });
  return request;
}

const ArtifactPayload = Schema.Struct({ title: Schema.String });
const decodeArtifactPayload = Schema.decodeUnknownEffect(ArtifactPayload);

function auditSchema(context: {
  readonly schema: { readonly key: string; readonly version: number };
}) {
  return (
    (context.schema.key === MARKETING_REVIEW_TRANSITION_SCHEMA.key &&
      context.schema.version === MARKETING_REVIEW_TRANSITION_SCHEMA.version) ||
    (context.schema.key === MARKETING_APPROVAL_TRANSITION_SCHEMA.key &&
      context.schema.version === MARKETING_APPROVAL_TRANSITION_SCHEMA.version)
  );
}

const registry: MarketingCanonicalRegistry = {
  validatePayload: (context, payload) => {
    if (auditSchema(context)) {
      return marketingAuditCanonicalSchemaHandler.validatePayload(context, payload);
    }
    if (
      !(
        (context.schema.key === "artifact/basic" && context.object.kind === "artifact") ||
        (context.schema.key === "source/basic" && context.object.kind === "source")
      )
    ) {
      return Effect.fail(
        new MarketingCanonicalValidationError({
          reason: "schema_reference_unregistered",
          reference: `${context.schema.key}@${context.schema.version}`,
        }),
      );
    }
    return decodeArtifactPayload(payload).pipe(
      Effect.map((value) => value as Schema.Json),
      Effect.mapError(
        () => new MarketingCanonicalValidationError({ reason: "payload_schema_invalid" }),
      ),
    );
  },
  projectFacts: (context, payload) =>
    auditSchema(context)
      ? marketingAuditCanonicalSchemaHandler.projectFacts(context, payload)
      : Effect.succeed([]),
  validateDefinition: () => Effect.void,
  validateRenderer: () => Effect.void,
};

const allPermissions = new Set<MarketingWorkspacePermission>([
  "bootstrap-new-organization",
  "join-existing-organization",
  "resolve-workspace",
  "revoke-membership",
  "delete-workspace",
  "link-t3-reference",
  "mark-t3-reference-stale",
  "delete-t3-reference",
  "backfill-workspace",
  "rollback-provisioning",
]);

function makeEnvironment(seed: number) {
  const workspaceStore = makeOrganizationWorkspaceStore<TestAuthority>({
    stateRoot: root(),
    authorize: (request, requirement) => {
      const grant = grants.get(request);
      if (
        grant === undefined ||
        !grant.enabled ||
        !allPermissions.has(requirement.permission) ||
        (requirement.permission === "join-existing-organization" &&
          requirement.requestedRole !== grant.invitedRole)
      ) {
        return Effect.fail(
          new MarketingActorResolutionError({ reason: "request_authority_rejected" }),
        );
      }
      if (requirement.permission === "resolve-workspace" && grant.resolveBudget !== undefined) {
        if (grant.resolveBudget <= 0) {
          return Effect.fail(
            new MarketingActorResolutionError({ reason: "request_authority_rejected" }),
          );
        }
        grant.resolveBudget -= 1;
      }
      return Effect.succeed(grant.actor);
    },
    authorizeRoleAdministration: (request) => {
      const grant = grants.get(request);
      return grant === undefined || !grant.enabled
        ? Effect.fail(new MarketingActorResolutionError({ reason: "request_authority_rejected" }))
        : Effect.succeed(grant.actor);
    },
  });
  const roleAuthorization = makeMarketingRoleAuthorization<TestAuthority>();
  const canonicalStore = makeMarketingCanonicalStore({
    workspaceStore,
    registry,
    authorize: roleAuthorization.authorizeCanonical,
  });
  const service = makeMarketingAuditService({ canonicalStore });
  const selection = {
    organizationId: MarketingOrganizationId.make(`morg_${uuid(seed)}`),
    projectId: MarketingProjectId.make(`mprj_${uuid(seed + 1)}`),
    workspaceId: MarketingWorkspaceId.make(`mwsp_${uuid(seed + 2)}`),
  };
  return { workspaceStore, canonicalStore, service, selection };
}

const now = DateTime.makeUnsafe("2035-01-02T03:04:05.000Z");
const isCanonicalNotFoundError = Schema.is(MarketingCanonicalNotFoundError);

describe("Marketing consequential audit service", () => {
  it.effect(
    "keeps author, reviewer, and approver receipts distinct across the full state path",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now.epochMilliseconds);
        const environment = makeEnvironment(1);
        const owner = authority(1, "approver");
        const editor = authority(2, "editor");
        const reviewer = authority(3, "reviewer");
        const ownerBinding = yield* environment.workspaceStore.bootstrap({
          requestAuthority: owner,
          selection: environment.selection,
          idempotencyKey: MarketingIdempotencyKey.make("audit-bootstrap-1"),
        });
        const editorBinding = yield* environment.workspaceStore.join({
          requestAuthority: editor,
          selection: environment.selection,
          role: "editor",
        });
        const reviewerBinding = yield* environment.workspaceStore.join({
          requestAuthority: reviewer,
          selection: environment.selection,
          role: "reviewer",
        });
        const artifactId = MarketingArtifactId.make(`mart_${uuid(10)}`);
        const sourceId = MarketingSourceId.make(`msrc_${uuid(9)}`);
        const source = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "source", id: sourceId },
          canonicalKey: MarketingCanonicalKey.make("sources/launch-research"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-source-1"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("source/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: "Launch research" },
        });
        const sourceLineage = [
          {
            sourceId,
            revision: { revisionId: source.revisionId, version: source.version },
          },
        ];
        const artifact = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "artifact", id: artifactId },
          canonicalKey: MarketingCanonicalKey.make("artifacts/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-artifact-1"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("artifact/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: "Launch brief" },
        });
        const authorship = projectMarketingArtifactAuthorship(artifact);
        assert.equal(authorship.actorId, editorBinding.marketingActorId);
        assert.equal(authorship.actorRole, "editor");

        const subject = {
          artifactId,
          revision: { revisionId: artifact.revisionId, version: artifact.version },
        };
        const reviewId = MarketingReviewId.make(`mrev_${uuid(11)}`);
        const requested = yield* environment.service.recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-review-request-1"),
          subject,
          action: "request-review",
          rationale: "  Ready\r\nfor review  ",
          sourceLineage,
        });
        assert.deepInclude(requested, {
          action: "request-review",
          capacity: "author",
          beforeState: "draft",
          afterState: "in-review",
          actorId: editorBinding.marketingActorId,
          actorRole: "editor",
        });
        assert.equal(requested.rationale, "Ready\nfor review");
        const repeatedRequest = yield* environment.service.recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-review-request-1"),
          subject,
          action: "request-review",
          rationale: "Ready\nfor review",
          sourceLineage,
        });
        assert.equal(
          repeatedRequest.review.revision.revisionId,
          requested.review.revision.revisionId,
        );
        assert.equal(
          DateTime.formatIso(repeatedRequest.occurredAt),
          DateTime.formatIso(requested.occurredAt),
        );

        const completed = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-review-complete-1"),
          subject,
          previousTransition: { kind: "review", reference: requested.review },
          action: "complete-review",
          rationale: "Claims and evidence checked",
          sourceLineage,
        });
        assert.equal(completed.actorId, reviewerBinding.marketingActorId);
        assert.equal(completed.actorRole, "reviewer");
        assert.equal(completed.afterState, "reviewed");

        const decisionId = MarketingDecisionId.make(`mdec_${uuid(12)}`);
        const approved = yield* environment.service.recordApprovalTransition({
          requestAuthority: owner,
          selection: environment.selection,
          decisionId,
          canonicalKey: MarketingCanonicalKey.make("audit/approval/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-approve-1"),
          subject,
          previousTransition: { kind: "review", reference: completed.review },
          action: "approve",
          rationale: "Approved for launch",
          sourceLineage,
        });
        assert.equal(approved.actorId, ownerBinding.marketingActorId);
        assert.equal(approved.actorRole, "approver");
        assert.equal(approved.afterState, "approved");
        assert.notEqual(requested.actorId, completed.actorId);
        assert.notEqual(completed.actorId, approved.actorId);

        const directFlip = yield* environment.service
          .recordApprovalTransition({
            requestAuthority: owner,
            selection: environment.selection,
            decisionId,
            canonicalKey: MarketingCanonicalKey.make("audit/approval/launch-brief"),
            expectedVersion: MarketingExpectedVersion.make(1),
            idempotencyKey: MarketingIdempotencyKey.make("audit-direct-flip-denied"),
            subject,
            previousTransition: { kind: "review", reference: completed.review },
            action: "reject",
            rationale: "Cannot skip the reopen transition",
          })
          .pipe(Effect.flip);
        assert.equal(directFlip._tag, "MarketingAuditValidationError");
        if (directFlip._tag === "MarketingAuditValidationError") {
          assert.equal(directFlip.reason, "invalid_transition");
        }

        const reopened = yield* environment.service.recordApprovalTransition({
          requestAuthority: owner,
          selection: environment.selection,
          decisionId,
          canonicalKey: MarketingCanonicalKey.make("audit/approval/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-reopen-1"),
          subject,
          previousTransition: { kind: "decision", reference: approved.decision },
          action: "reopen",
          rationale: "New evidence requires another review",
          sourceLineage,
        });
        assert.equal(reopened.beforeState, "approved");
        assert.equal(reopened.afterState, "in-review");

        const rereviewed = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/launch-brief"),
          expectedVersion: MarketingExpectedVersion.make(2),
          idempotencyKey: MarketingIdempotencyKey.make("audit-rereview-1"),
          subject,
          previousTransition: { kind: "decision", reference: reopened.decision },
          action: "complete-review",
          rationale: "New evidence checked",
          sourceLineage,
        });
        assert.equal(rereviewed.beforeState, "in-review");
        assert.equal(rereviewed.afterState, "reviewed");

        const storedApproval = yield* environment.canonicalStore.read({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "decision", id: decisionId },
        });
        assert.deepEqual(storedApproval.artifactReferences, [subject]);
        assert.deepEqual(storedApproval.decisionReferences, [approved.decision]);
        assert.deepEqual(storedApproval.sourceLineage, sourceLineage);
        assert.equal(storedApproval.actorId, ownerBinding.marketingActorId);
        assert.equal(storedApproval.actorRole, "approver");
        assert.equal(
          DateTime.formatIso(storedApproval.updatedAt),
          DateTime.formatIso(reopened.occurredAt),
        );
        const exported = yield* environment.canonicalStore.exportSnapshot({
          requestAuthority: owner,
          selection: environment.selection,
        });
        assert.equal(exported.exportedByActorId, ownerBinding.marketingActorId);
        assert.equal(exported.exportedByRole, "approver");
        const exportedDecision = exported.records.find(
          (record) => record.object.kind === "decision" && record.object.id === decisionId,
        );
        assert.isDefined(exportedDecision);
        assert.equal(exportedDecision?.actorId, reopened.actorId);
        assert.equal(exportedDecision?.actorRole, reopened.actorRole);
      }),
  );

  it.effect("fails closed for insufficient, revoked, or unavailable identities", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now.epochMilliseconds);
      const environment = makeEnvironment(30);
      const owner = authority(30, "approver");
      const editor = authority(31, "editor");
      const reviewer = authority(32, "reviewer");
      const revokedApprover = authority(33, "approver");
      const ownerBinding = yield* environment.workspaceStore.bootstrap({
        requestAuthority: owner,
        selection: environment.selection,
        idempotencyKey: MarketingIdempotencyKey.make("audit-bootstrap-30"),
      });
      yield* environment.workspaceStore.join({
        requestAuthority: editor,
        selection: environment.selection,
        role: "editor",
      });
      yield* environment.workspaceStore.join({
        requestAuthority: reviewer,
        selection: environment.selection,
        role: "reviewer",
      });
      const revokedBinding = yield* environment.workspaceStore.join({
        requestAuthority: revokedApprover,
        selection: environment.selection,
        role: "approver",
      });
      const artifactId = MarketingArtifactId.make(`mart_${uuid(40)}`);
      const artifact = yield* environment.canonicalStore.write({
        requestAuthority: editor,
        selection: environment.selection,
        object: { kind: "artifact", id: artifactId },
        canonicalKey: MarketingCanonicalKey.make("artifacts/authorization-proof"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-artifact-30"),
        schema: {
          key: MarketingCanonicalRegistryKey.make("artifact/basic"),
          version: MarketingCanonicalVersion.make(1),
        },
        payload: { title: "Authorization proof" },
      });
      const subject = {
        artifactId,
        revision: { revisionId: artifact.revisionId, version: artifact.version },
      };
      const reviewId = MarketingReviewId.make(`mrev_${uuid(41)}`);
      const requested = yield* environment.service.recordReviewTransition({
        requestAuthority: editor,
        selection: environment.selection,
        reviewId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/authorization-proof"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-request-30"),
        subject,
        action: "request-review",
        rationale: "Review requested",
      });

      const editorReviewFailure = yield* environment.service
        .recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/authorization-proof"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-editor-review-denied"),
          subject,
          previousTransition: { kind: "review", reference: requested.review },
          action: "complete-review",
          rationale: "I should not be able to review",
        })
        .pipe(Effect.flip);
      assert.equal(editorReviewFailure._tag, "MarketingCanonicalAuthorizationError");

      const completed = yield* environment.service.recordReviewTransition({
        requestAuthority: reviewer,
        selection: environment.selection,
        reviewId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/authorization-proof"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-review-30"),
        subject,
        previousTransition: { kind: "review", reference: requested.review },
        action: "complete-review",
        rationale: "Reviewed",
      });

      const reviewerApprovalFailure = yield* environment.service
        .recordApprovalTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          decisionId: MarketingDecisionId.make(`mdec_${uuid(42)}`),
          canonicalKey: MarketingCanonicalKey.make("audit/approval/reviewer-denied"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-reviewer-approve-denied"),
          subject,
          previousTransition: { kind: "review", reference: completed.review },
          action: "approve",
          rationale: "I should not be able to approve",
        })
        .pipe(Effect.flip);
      assert.equal(reviewerApprovalFailure._tag, "MarketingCanonicalAuthorizationError");

      assert.isTrue(
        yield* environment.workspaceStore.revokeMembership({
          requestAuthority: owner,
          selection: environment.selection,
          targetMarketingActorId: revokedBinding.marketingActorId,
        }),
      );
      const revokedDecisionId = MarketingDecisionId.make(`mdec_${uuid(43)}`);
      const revokedFailure = yield* environment.service
        .recordApprovalTransition({
          requestAuthority: revokedApprover,
          selection: environment.selection,
          decisionId: revokedDecisionId,
          canonicalKey: MarketingCanonicalKey.make("audit/approval/revoked-denied"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-revoked-denied"),
          subject,
          previousTransition: { kind: "review", reference: completed.review },
          action: "approve",
          rationale: "Revoked actor cannot approve",
        })
        .pipe(Effect.flip);
      assert.equal(revokedFailure._tag, "MarketingActorResolutionError");

      const missing = yield* environment.canonicalStore
        .read({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "decision", id: revokedDecisionId },
        })
        .pipe(Effect.flip);
      assert.isTrue(isCanonicalNotFoundError(missing));
      assert.equal(ownerBinding.marketingRole, "approver");
    }),
  );

  it.effect(
    "revalidates authority after subject read and lets only one stale-version race commit",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now.epochMilliseconds);
        const environment = makeEnvironment(60);
        const owner = authority(60, "approver");
        const editor = authority(61, "editor");
        const expiringEditor = authority(62, "editor");
        yield* environment.workspaceStore.bootstrap({
          requestAuthority: owner,
          selection: environment.selection,
          idempotencyKey: MarketingIdempotencyKey.make("audit-bootstrap-60"),
        });
        yield* environment.workspaceStore.join({
          requestAuthority: editor,
          selection: environment.selection,
          role: "editor",
        });
        yield* environment.workspaceStore.join({
          requestAuthority: expiringEditor,
          selection: environment.selection,
          role: "editor",
        });
        const artifactId = MarketingArtifactId.make(`mart_${uuid(70)}`);
        const artifact = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "artifact", id: artifactId },
          canonicalKey: MarketingCanonicalKey.make("artifacts/race-proof"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-artifact-60"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("artifact/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: "Race proof" },
        });
        const subject = {
          artifactId,
          revision: { revisionId: artifact.revisionId, version: artifact.version },
        };

        const expiringGrant = grants.get(expiringEditor)!;
        expiringGrant.resolveBudget = 1;
        const expiringReviewId = MarketingReviewId.make(`mrev_${uuid(71)}`);
        const expired = yield* environment.service
          .recordReviewTransition({
            requestAuthority: expiringEditor,
            selection: environment.selection,
            reviewId: expiringReviewId,
            canonicalKey: MarketingCanonicalKey.make("audit/review/expired-between-read-write"),
            expectedVersion: MarketingExpectedVersion.make(0),
            idempotencyKey: MarketingIdempotencyKey.make("audit-expired-between-read-write"),
            subject,
            action: "request-review",
            rationale: "Must revalidate",
          })
          .pipe(Effect.flip);
        assert.equal(expired._tag, "MarketingActorResolutionError");

        const raceReviewId = MarketingReviewId.make(`mrev_${uuid(72)}`);
        const base = {
          requestAuthority: editor,
          selection: environment.selection,
          reviewId: raceReviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/race"),
          expectedVersion: MarketingExpectedVersion.make(0),
          subject,
          action: "request-review" as const,
          rationale: "Race-safe request",
        };
        const outcomes = yield* Effect.all(
          [
            Effect.result(
              environment.service.recordReviewTransition({
                ...base,
                idempotencyKey: MarketingIdempotencyKey.make("audit-race-a"),
              }),
            ),
            Effect.result(
              environment.service.recordReviewTransition({
                ...base,
                idempotencyKey: MarketingIdempotencyKey.make("audit-race-b"),
              }),
            ),
          ],
          { concurrency: "unbounded" },
        );
        assert.equal(outcomes.filter((outcome) => outcome._tag === "Success").length, 1);
        const raceFailure = outcomes.find((outcome) => outcome._tag === "Failure");
        assert.isDefined(raceFailure);
        if (raceFailure?._tag === "Failure") {
          assert.equal(raceFailure.failure._tag, "MarketingCanonicalConflictError");
          if (raceFailure.failure._tag === "MarketingCanonicalConflictError") {
            assert.equal(raceFailure.failure.reason, "stale_version");
          }
        }

        const expiredMissing = yield* environment.canonicalStore
          .read({
            requestAuthority: owner,
            selection: environment.selection,
            object: { kind: "review", id: expiringReviewId },
          })
          .pipe(Effect.flip);
        assert.equal(expiredMissing._tag, "MarketingCanonicalNotFoundError");
      }),
  );
});
