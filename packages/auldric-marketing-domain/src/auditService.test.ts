// @effect-diagnostics nodeBuiltinImport:off - integration proof uses disposable physical organization databases.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { afterEach, assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import {
  MARKETING_APPROVAL_TRANSITION_SCHEMA,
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
  makeMarketingCanonicalRegistryWithSchemaHandlers,
  marketingEvidenceCanonicalSchemaHandler,
} from "./evidenceCanonicalRegistry.ts";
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
import {
  type MarketingAuthorizedActorIdentity,
  makeOrganizationWorkspaceStore,
  organizationWorkspaceDatabasePath,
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

const fallbackRegistry: MarketingCanonicalRegistry = {
  validatePayload: (context, payload) => {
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
  projectFacts: () => Effect.succeed([]),
  validateDefinition: () => Effect.void,
  validateRenderer: () => Effect.void,
};

const registry = makeMarketingCanonicalRegistryWithSchemaHandlers({
  handlers: [marketingEvidenceCanonicalSchemaHandler, marketingAuditCanonicalSchemaHandler],
  fallback: fallbackRegistry,
});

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
  const stateRoot = root();
  const workspaceStore = makeOrganizationWorkspaceStore<TestAuthority>({
    stateRoot,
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
  return { stateRoot, workspaceStore, canonicalStore, service, selection };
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
        const subject = {
          artifactId,
          revision: { revisionId: artifact.revisionId, version: artifact.version },
        };
        const authorship = yield* environment.service.readArtifactAuthorship({
          requestAuthority: editor,
          selection: environment.selection,
          subject,
        });
        assert.equal(authorship.actorId, editorBinding.marketingActorId);
        assert.equal(authorship.actorRole, "editor");
        assert.equal(authorship.verification, "canonical-read-back");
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
        assert.equal(directFlip._tag, "MarketingCanonicalConflictError");
        if (directFlip._tag === "MarketingCanonicalConflictError") {
          assert.equal(directFlip.reason, "audit_aggregate_stale");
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

        const directReapproval = yield* environment.service
          .recordApprovalTransition({
            requestAuthority: owner,
            selection: environment.selection,
            decisionId,
            canonicalKey: MarketingCanonicalKey.make("audit/approval/launch-brief"),
            expectedVersion: MarketingExpectedVersion.make(2),
            idempotencyKey: MarketingIdempotencyKey.make("audit-direct-reapprove-denied"),
            subject,
            previousTransition: { kind: "review", reference: completed.review },
            action: "approve",
            rationale: "Cannot approve while the aggregate is back in review",
          })
          .pipe(Effect.flip);
        assert.equal(directReapproval._tag, "MarketingCanonicalConflictError");
        if (directReapproval._tag === "MarketingCanonicalConflictError") {
          assert.equal(directReapproval.reason, "audit_aggregate_stale");
        }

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

  it.effect(
    "resubmits the exact replacement revision and preserves one review-to-approval aggregate",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now.epochMilliseconds);
        const environment = makeEnvironment(100);
        const owner = authority(100, "approver");
        const editor = authority(101, "editor");
        const reviewer = authority(102, "reviewer");
        yield* environment.workspaceStore.bootstrap({
          requestAuthority: owner,
          selection: environment.selection,
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-bootstrap"),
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
        const artifactId = MarketingArtifactId.make(`mart_${uuid(110)}`);
        const artifactV1 = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "artifact", id: artifactId },
          canonicalKey: MarketingCanonicalKey.make("artifacts/resubmit-proof"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-artifact-v1"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("artifact/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: "First draft" },
        });
        const subjectV1 = {
          artifactId,
          revision: { revisionId: artifactV1.revisionId, version: artifactV1.version },
        };
        const initialReviewId = MarketingReviewId.make(`mrev_${uuid(111)}`);
        const requested = yield* environment.service.recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId: initialReviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/resubmit-initial"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-request"),
          subject: subjectV1,
          action: "request-review",
          rationale: "Ready for review",
        });
        const changesRequested = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId: initialReviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/resubmit-initial"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-changes"),
          subject: subjectV1,
          previousTransition: { kind: "review", reference: requested.review },
          action: "request-changes",
          rationale: "Clarify the launch claim",
        });

        const artifactV2 = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "artifact", id: artifactId },
          canonicalKey: MarketingCanonicalKey.make("artifacts/resubmit-proof"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-artifact-v2"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("artifact/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: "Clarified draft" },
        });
        const subjectV2 = {
          artifactId,
          revision: { revisionId: artifactV2.revisionId, version: artifactV2.version },
        };
        const resubmitted = yield* environment.service.recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId: initialReviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/resubmit-initial"),
          expectedVersion: MarketingExpectedVersion.make(2),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-submit"),
          previousSubject: subjectV1,
          subject: subjectV2,
          previousTransition: { kind: "review", reference: changesRequested.review },
          action: "resubmit",
          rationale: "The requested clarification is now in revision two",
        });
        assert.equal(resubmitted.beforeState, "changes-requested");
        assert.equal(resubmitted.afterState, "in-review");
        assert.deepEqual(resubmitted.previousSubject, subjectV1);
        assert.deepEqual(resubmitted.subject, subjectV2);
        assert.equal(resubmitted.aggregateId, requested.aggregateId);
        assert.equal(resubmitted.aggregateVersion, 3);
        assert.equal(resubmitted.actorRole, "editor");

        const completed = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId: initialReviewId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/resubmit-initial"),
          expectedVersion: MarketingExpectedVersion.make(3),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-complete"),
          subject: subjectV2,
          previousTransition: { kind: "review", reference: resubmitted.review },
          action: "complete-review",
          rationale: "The changed revision resolves the request",
        });
        const approved = yield* environment.service.recordApprovalTransition({
          requestAuthority: owner,
          selection: environment.selection,
          decisionId: MarketingDecisionId.make(`mdec_${uuid(113)}`),
          canonicalKey: MarketingCanonicalKey.make("audit/approval/resubmit-proof"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-approve"),
          subject: subjectV2,
          previousTransition: { kind: "review", reference: completed.review },
          action: "approve",
          rationale: "Revision two is approved",
        });
        assert.equal(approved.aggregateId, requested.aggregateId);
        assert.equal(approved.aggregateVersion, 5);

        const storedResubmission = yield* environment.canonicalStore.readRevision({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "review", id: initialReviewId },
          revision: resubmitted.review.revision,
        });
        assert.deepEqual(storedResubmission.artifactReferences, [subjectV1, subjectV2]);
        const resubmitDatabase = new NodeSqlite.DatabaseSync(
          organizationWorkspaceDatabasePath(
            environment.stateRoot,
            environment.selection.organizationId,
          ),
          { readOnly: true },
        );
        const resubmitRoleReceipt = resubmitDatabase
          .prepare(
            `SELECT operation
             FROM auldric_canonical_role_receipts
             WHERE revision_id = ?`,
          )
          .get(resubmitted.review.revision.revisionId) as unknown as {
          readonly operation: string;
        };
        resubmitDatabase.close();
        assert.equal(resubmitRoleReceipt.operation, "resubmit-review-revision");
        const decisionProvenance = yield* environment.service.readDecisionProvenance({
          requestAuthority: owner,
          selection: environment.selection,
          decision: approved.decision,
        });
        assert.equal(decisionProvenance.verification, "canonical-read-back");
        assert.equal(decisionProvenance.approvalProof, "verified");

        const oldSubjectReclaim = yield* environment.service
          .recordReviewTransition({
            requestAuthority: editor,
            selection: environment.selection,
            reviewId: MarketingReviewId.make(`mrev_${uuid(114)}`),
            canonicalKey: MarketingCanonicalKey.make("audit/review/reclaim-old-revision"),
            expectedVersion: MarketingExpectedVersion.make(0),
            idempotencyKey: MarketingIdempotencyKey.make("audit-resubmit-reclaim-old"),
            subject: subjectV1,
            action: "request-review",
            rationale: "An old subject cannot fork a fresh audit history",
          })
          .pipe(Effect.flip);
        assert.equal(oldSubjectReclaim._tag, "MarketingCanonicalConflictError");
        if (oldSubjectReclaim._tag === "MarketingCanonicalConflictError") {
          assert.equal(oldSubjectReclaim.reason, "audit_subject_already_claimed");
        }
      }),
  );

  it.effect.each(["approve", "reject"] as const)(
    "allows a reopened aggregate through changes, resubmission, review, and $0",
    (finalAction) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now.epochMilliseconds);
        const seed = finalAction === "approve" ? 200 : 230;
        const environment = makeEnvironment(seed);
        const owner = authority(seed, "approver");
        const editor = authority(seed + 1, "editor");
        const reviewer = authority(seed + 2, "reviewer");
        yield* environment.workspaceStore.bootstrap({
          requestAuthority: owner,
          selection: environment.selection,
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-bootstrap`),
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

        const artifactId = MarketingArtifactId.make(`mart_${uuid(seed + 10)}`);
        const artifactV1 = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "artifact", id: artifactId },
          canonicalKey: MarketingCanonicalKey.make(`artifacts/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-artifact-v1`),
          schema: {
            key: MarketingCanonicalRegistryKey.make("artifact/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: `Initial ${finalAction} cycle revision` },
        });
        const subjectV1 = {
          artifactId,
          revision: { revisionId: artifactV1.revisionId, version: artifactV1.version },
        };
        const reviewId = MarketingReviewId.make(`mrev_${uuid(seed + 11)}`);
        const requested = yield* environment.service.recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make(`audit/review/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-request`),
          subject: subjectV1,
          action: "request-review",
          rationale: "Start the initial review",
        });
        const initiallyReviewed = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make(`audit/review/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-initial-review`),
          subject: subjectV1,
          previousTransition: { kind: "review", reference: requested.review },
          action: "complete-review",
          rationale: "Complete the initial review",
        });
        const decisionId = MarketingDecisionId.make(`mdec_${uuid(seed + 12)}`);
        const initiallyApproved = yield* environment.service.recordApprovalTransition({
          requestAuthority: owner,
          selection: environment.selection,
          decisionId,
          canonicalKey: MarketingCanonicalKey.make(`audit/approval/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make(
            `audit-cycle-${finalAction}-initial-approval`,
          ),
          subject: subjectV1,
          previousTransition: { kind: "review", reference: initiallyReviewed.review },
          action: "approve",
          rationale: "Approve before exercising the reopened cycle",
        });
        const reopened = yield* environment.service.recordApprovalTransition({
          requestAuthority: owner,
          selection: environment.selection,
          decisionId,
          canonicalKey: MarketingCanonicalKey.make(`audit/approval/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-reopen`),
          subject: subjectV1,
          previousTransition: { kind: "decision", reference: initiallyApproved.decision },
          action: "reopen",
          rationale: "Reopen for a material revision",
        });
        const changesRequested = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make(`audit/review/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(2),
          idempotencyKey: MarketingIdempotencyKey.make(
            `audit-cycle-${finalAction}-request-changes`,
          ),
          subject: subjectV1,
          previousTransition: { kind: "decision", reference: reopened.decision },
          action: "request-changes",
          rationale: "Request a material revision after reopening",
        });
        const artifactV2 = yield* environment.canonicalStore.write({
          requestAuthority: editor,
          selection: environment.selection,
          object: { kind: "artifact", id: artifactId },
          canonicalKey: MarketingCanonicalKey.make(`artifacts/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-artifact-v2`),
          schema: {
            key: MarketingCanonicalRegistryKey.make("artifact/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { title: `Revised ${finalAction} cycle artifact` },
        });
        const subjectV2 = {
          artifactId,
          revision: { revisionId: artifactV2.revisionId, version: artifactV2.version },
        };
        const resubmitted = yield* environment.service.recordReviewTransition({
          requestAuthority: editor,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make(`audit/review/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(3),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-resubmit`),
          previousSubject: subjectV1,
          subject: subjectV2,
          previousTransition: { kind: "review", reference: changesRequested.review },
          action: "resubmit",
          rationale: "Submit the exact replacement revision",
        });
        const reviewed = yield* environment.service.recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId,
          canonicalKey: MarketingCanonicalKey.make(`audit/review/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(4),
          idempotencyKey: MarketingIdempotencyKey.make(
            `audit-cycle-${finalAction}-complete-review`,
          ),
          subject: subjectV2,
          previousTransition: { kind: "review", reference: resubmitted.review },
          action: "complete-review",
          rationale: "The replacement revision satisfies review",
        });
        const finalInput = {
          requestAuthority: owner,
          selection: environment.selection,
          decisionId,
          canonicalKey: MarketingCanonicalKey.make(`audit/approval/reopened-${finalAction}-cycle`),
          expectedVersion: MarketingExpectedVersion.make(2),
          idempotencyKey: MarketingIdempotencyKey.make(`audit-cycle-${finalAction}-final`),
          subject: subjectV2,
          previousTransition: { kind: "review" as const, reference: reviewed.review },
          action: finalAction,
          rationale: `Final ${finalAction} after the complete reopened cycle`,
        };
        const finalDecision = yield* environment.service.recordApprovalTransition(finalInput);
        const repeated = yield* environment.service.recordApprovalTransition(finalInput);
        assert.equal(finalDecision.beforeState, "reviewed");
        assert.equal(finalDecision.afterState, finalAction === "approve" ? "approved" : "rejected");
        assert.equal(finalDecision.aggregateId, requested.aggregateId);
        assert.equal(finalDecision.aggregateVersion, 8);
        assert.equal(
          repeated.decision.revision.revisionId,
          finalDecision.decision.revision.revisionId,
        );
      }),
  );

  it.effect("permanently reserves claimed audit objects from generic writes", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now.epochMilliseconds);
      const environment = makeEnvironment(260);
      const owner = authority(260, "approver");
      const editor = authority(261, "editor");
      const reviewer = authority(262, "reviewer");
      yield* environment.workspaceStore.bootstrap({
        requestAuthority: owner,
        selection: environment.selection,
        idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-bootstrap"),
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
      const permissiveFallback: MarketingCanonicalRegistry = {
        validatePayload: (_context, payload) => Effect.succeed(payload),
        projectFacts: () => Effect.succeed([]),
        validateDefinition: () => Effect.void,
        validateRenderer: () => Effect.void,
      };
      const permissiveCanonicalStore = makeMarketingCanonicalStore({
        workspaceStore: environment.workspaceStore,
        registry: makeMarketingCanonicalRegistryWithSchemaHandlers({
          handlers: [marketingAuditCanonicalSchemaHandler],
          fallback: permissiveFallback,
        }),
        authorize: makeMarketingRoleAuthorization<TestAuthority>().authorizeCanonical,
      });

      const artifactId = MarketingArtifactId.make(`mart_${uuid(270)}`);
      const artifact = yield* environment.canonicalStore.write({
        requestAuthority: editor,
        selection: environment.selection,
        object: { kind: "artifact", id: artifactId },
        canonicalKey: MarketingCanonicalKey.make("artifacts/audit-object-reservation"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-artifact"),
        schema: {
          key: MarketingCanonicalRegistryKey.make("artifact/basic"),
          version: MarketingCanonicalVersion.make(1),
        },
        payload: { title: "Audit object reservation" },
      });
      const subject = {
        artifactId,
        revision: { revisionId: artifact.revisionId, version: artifact.version },
      };
      const reviewId = MarketingReviewId.make(`mrev_${uuid(271)}`);
      const requested = yield* environment.service.recordReviewTransition({
        requestAuthority: editor,
        selection: environment.selection,
        reviewId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-reservation"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-request"),
        subject,
        action: "request-review",
        rationale: "Claim this review object",
      });

      const genericWrite = yield* permissiveCanonicalStore
        .write({
          requestAuthority: reviewer,
          selection: environment.selection,
          object: { kind: "review", id: reviewId },
          canonicalKey: MarketingCanonicalKey.make("audit/review/object-reservation"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-generic-write"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("review/permissive-generic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { note: "A permissive fallback must not advance a claimed audit object" },
        })
        .pipe(Effect.flip);
      assert.equal(genericWrite._tag, "MarketingCanonicalConflictError");
      if (genericWrite._tag === "MarketingCanonicalConflictError") {
        assert.equal(genericWrite.reason, "audit_object_already_claimed");
      }
      const unchangedReview = yield* environment.canonicalStore.read({
        requestAuthority: reviewer,
        selection: environment.selection,
        object: { kind: "review", id: reviewId },
      });
      assert.equal(unchangedReview.version, 1);
      assert.equal(unchangedReview.revisionId, requested.review.revision.revisionId);

      const databasePath = organizationWorkspaceDatabasePath(
        environment.stateRoot,
        environment.selection.organizationId,
      );
      const database = new NodeSqlite.DatabaseSync(databasePath);
      const aggregateHead = database
        .prepare(
          `SELECT current_state AS currentState, aggregate_version AS aggregateVersion,
                  head_object_id AS headObjectId, head_revision_id AS headRevisionId
           FROM auldric_marketing_audit_aggregate_heads
           WHERE aggregate_id = ?`,
        )
        .get(requested.aggregateId);
      assert.deepEqual(aggregateHead, {
        currentState: "in-review",
        aggregateVersion: 1,
        headObjectId: reviewId,
        headRevisionId: requested.review.revision.revisionId,
      });
      const directRevisionId = `mcrv_${uuid(272)}`;
      assert.throws(
        () =>
          database
            .prepare(
              `INSERT INTO auldric_canonical_revisions(
                 revision_id, object_id, object_kind, version, environment_id,
                 schema_key, schema_version, definition_key, definition_version,
                 workflow_instance_id, workflow_revision_id, workflow_revision_version,
                 stage_key, step_key, renderer_key, renderer_version,
                 projection_source_object_id, projection_source_revision_id,
                 projection_source_version, payload_json, payload_sha256,
                 actor_id, idempotency_key, created_at
               )
               SELECT ?, object_id, object_kind, version + 1, environment_id,
                      'review/permissive-generic', 1, definition_key, definition_version,
                      workflow_instance_id, workflow_revision_id, workflow_revision_version,
                      stage_key, step_key, renderer_key, renderer_version,
                      projection_source_object_id, projection_source_revision_id,
                      projection_source_version, payload_json, payload_sha256,
                      actor_id, ?, created_at
               FROM auldric_canonical_revisions
               WHERE revision_id = ?`,
            )
            .run(
              directRevisionId,
              "audit-reservation-direct-generic-write",
              requested.review.revision.revisionId,
            ),
        /claimed Marketing audit objects require their audit schema/u,
      );
      const directRevisionCount = database
        .prepare(
          `SELECT COUNT(*) AS count
           FROM auldric_canonical_revisions
           WHERE revision_id = ?`,
        )
        .get(directRevisionId) as unknown as { readonly count: number };
      database.close();
      assert.equal(directRevisionCount.count, 0);

      const completed = yield* environment.service.recordReviewTransition({
        requestAuthority: reviewer,
        selection: environment.selection,
        reviewId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-reservation"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-complete"),
        subject,
        previousTransition: { kind: "review", reference: requested.review },
        action: "complete-review",
        rationale: "The legitimate audit transition still succeeds",
      });
      assert.equal(completed.aggregateId, requested.aggregateId);
      assert.equal(completed.aggregateVersion, 2);
      assert.equal(completed.review.revision.version, 2);

      const decisionId = MarketingDecisionId.make(`mdec_${uuid(273)}`);
      const approved = yield* environment.service.recordApprovalTransition({
        requestAuthority: owner,
        selection: environment.selection,
        decisionId,
        canonicalKey: MarketingCanonicalKey.make("audit/approval/object-reservation"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-approve"),
        subject,
        previousTransition: { kind: "review", reference: completed.review },
        action: "approve",
        rationale: "Claim the decision object",
      });
      const genericDecisionWrite = yield* permissiveCanonicalStore
        .write({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "decision", id: decisionId },
          canonicalKey: MarketingCanonicalKey.make("audit/approval/object-reservation"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-generic-decision-write"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("decision/permissive-generic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { note: "A claimed decision cannot become generic content" },
        })
        .pipe(Effect.flip);
      assert.equal(genericDecisionWrite._tag, "MarketingCanonicalConflictError");
      if (genericDecisionWrite._tag === "MarketingCanonicalConflictError") {
        assert.equal(genericDecisionWrite.reason, "audit_object_already_claimed");
      }
      const unchangedDecision = yield* environment.canonicalStore.read({
        requestAuthority: owner,
        selection: environment.selection,
        object: { kind: "decision", id: decisionId },
      });
      assert.equal(unchangedDecision.version, 1);
      assert.equal(unchangedDecision.revisionId, approved.decision.revision.revisionId);
      const decisionDatabase = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
      const approvedHead = decisionDatabase
        .prepare(
          `SELECT current_state AS currentState, aggregate_version AS aggregateVersion,
                  head_object_id AS headObjectId, head_revision_id AS headRevisionId
           FROM auldric_marketing_audit_aggregate_heads
           WHERE aggregate_id = ?`,
        )
        .get(requested.aggregateId);
      decisionDatabase.close();
      assert.deepEqual(approvedHead, {
        currentState: "approved",
        aggregateVersion: 3,
        headObjectId: decisionId,
        headRevisionId: approved.decision.revision.revisionId,
      });
      const reopened = yield* environment.service.recordApprovalTransition({
        requestAuthority: owner,
        selection: environment.selection,
        decisionId,
        canonicalKey: MarketingCanonicalKey.make("audit/approval/object-reservation"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-reservation-reopen"),
        subject,
        previousTransition: { kind: "decision", reference: approved.decision },
        action: "reopen",
        rationale: "The legitimate decision transition still succeeds",
      });
      assert.equal(reopened.aggregateId, requested.aggregateId);
      assert.equal(reopened.aggregateVersion, 4);
      assert.equal(reopened.decision.revision.version, 2);
    }),
  );

  it.effect("atomically binds each aggregate to one review and one decision object", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now.epochMilliseconds);
      const environment = makeEnvironment(160);
      const owner = authority(160, "approver");
      const editor = authority(161, "editor");
      const reviewer = authority(162, "reviewer");
      yield* environment.workspaceStore.bootstrap({
        requestAuthority: owner,
        selection: environment.selection,
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-bootstrap"),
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

      const artifactAId = MarketingArtifactId.make(`mart_${uuid(170)}`);
      const artifactBId = MarketingArtifactId.make(`mart_${uuid(171)}`);
      const artifactA = yield* environment.canonicalStore.write({
        requestAuthority: editor,
        selection: environment.selection,
        object: { kind: "artifact", id: artifactAId },
        canonicalKey: MarketingCanonicalKey.make("artifacts/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-artifact-a"),
        schema: {
          key: MarketingCanonicalRegistryKey.make("artifact/basic"),
          version: MarketingCanonicalVersion.make(1),
        },
        payload: { title: "Object claim A" },
      });
      const artifactB = yield* environment.canonicalStore.write({
        requestAuthority: editor,
        selection: environment.selection,
        object: { kind: "artifact", id: artifactBId },
        canonicalKey: MarketingCanonicalKey.make("artifacts/object-claim-b"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-artifact-b"),
        schema: {
          key: MarketingCanonicalRegistryKey.make("artifact/basic"),
          version: MarketingCanonicalVersion.make(1),
        },
        payload: { title: "Object claim B" },
      });
      const subjectA = {
        artifactId: artifactAId,
        revision: { revisionId: artifactA.revisionId, version: artifactA.version },
      };
      const subjectB = {
        artifactId: artifactBId,
        revision: { revisionId: artifactB.revisionId, version: artifactB.version },
      };
      const reviewAId = MarketingReviewId.make(`mrev_${uuid(172)}`);
      const reviewBId = MarketingReviewId.make(`mrev_${uuid(173)}`);
      const requestedA = yield* environment.service.recordReviewTransition({
        requestAuthority: editor,
        selection: environment.selection,
        reviewId: reviewAId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-request-a"),
        subject: subjectA,
        action: "request-review",
        rationale: "Review aggregate A",
      });
      const requestedB = yield* environment.service.recordReviewTransition({
        requestAuthority: editor,
        selection: environment.selection,
        reviewId: reviewBId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-claim-b"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-request-b"),
        subject: subjectB,
        action: "request-review",
        rationale: "Review aggregate B",
      });
      const completedA = yield* environment.service.recordReviewTransition({
        requestAuthority: reviewer,
        selection: environment.selection,
        reviewId: reviewAId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-complete-a"),
        subject: subjectA,
        previousTransition: { kind: "review", reference: requestedA.review },
        action: "complete-review",
        rationale: "Aggregate A reviewed",
      });
      const decisionAId = MarketingDecisionId.make(`mdec_${uuid(174)}`);
      const approvedA = yield* environment.service.recordApprovalTransition({
        requestAuthority: owner,
        selection: environment.selection,
        decisionId: decisionAId,
        canonicalKey: MarketingCanonicalKey.make("audit/approval/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-approve-a"),
        subject: subjectA,
        previousTransition: { kind: "review", reference: completedA.review },
        action: "approve",
        rationale: "Approve aggregate A",
      });
      const reopenedA = yield* environment.service.recordApprovalTransition({
        requestAuthority: owner,
        selection: environment.selection,
        decisionId: decisionAId,
        canonicalKey: MarketingCanonicalKey.make("audit/approval/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-reopen-a"),
        subject: subjectA,
        previousTransition: { kind: "decision", reference: approvedA.decision },
        action: "reopen",
        rationale: "Reopen aggregate A",
      });

      const takeReviewB = yield* environment.service
        .recordReviewTransition({
          requestAuthority: reviewer,
          selection: environment.selection,
          reviewId: reviewBId,
          canonicalKey: MarketingCanonicalKey.make("audit/review/object-claim-b"),
          expectedVersion: MarketingExpectedVersion.make(1),
          idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-a-takes-b"),
          subject: subjectA,
          previousTransition: { kind: "decision", reference: reopenedA.decision },
          action: "complete-review",
          rationale: "Aggregate A must not take aggregate B's review object",
        })
        .pipe(Effect.flip);
      assert.equal(takeReviewB._tag, "MarketingCanonicalConflictError");
      if (takeReviewB._tag === "MarketingCanonicalConflictError") {
        assert.equal(takeReviewB.reason, "audit_object_already_claimed");
      }
      const untouchedReviewB = yield* environment.canonicalStore.read({
        requestAuthority: reviewer,
        selection: environment.selection,
        object: { kind: "review", id: reviewBId },
      });
      assert.equal(untouchedReviewB.version, 1);
      const completedB = yield* environment.service.recordReviewTransition({
        requestAuthority: reviewer,
        selection: environment.selection,
        reviewId: reviewBId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-claim-b"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-complete-b"),
        subject: subjectB,
        previousTransition: { kind: "review", reference: requestedB.review },
        action: "complete-review",
        rationale: "Aggregate B remains live",
      });
      assert.equal(completedB.aggregateId, requestedB.aggregateId);

      const rereviewedA = yield* environment.service.recordReviewTransition({
        requestAuthority: reviewer,
        selection: environment.selection,
        reviewId: reviewAId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(2),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-rereview-a"),
        subject: subjectA,
        previousTransition: { kind: "decision", reference: reopenedA.decision },
        action: "complete-review",
        rationale: "Review aggregate A again",
      });
      const freshDecisionId = MarketingDecisionId.make(`mdec_${uuid(175)}`);
      const freshDecision = yield* environment.service
        .recordApprovalTransition({
          requestAuthority: owner,
          selection: environment.selection,
          decisionId: freshDecisionId,
          canonicalKey: MarketingCanonicalKey.make("audit/approval/object-claim-a-fresh"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-fresh-decision"),
          subject: subjectA,
          previousTransition: { kind: "review", reference: rereviewedA.review },
          action: "approve",
          rationale: "A fresh decision ID must not fork the aggregate",
        })
        .pipe(Effect.flip);
      assert.equal(freshDecision._tag, "MarketingCanonicalConflictError");
      if (freshDecision._tag === "MarketingCanonicalConflictError") {
        assert.equal(freshDecision.reason, "audit_object_already_claimed");
      }
      const rolledBackFreshDecision = yield* environment.canonicalStore
        .read({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "decision", id: freshDecisionId },
        })
        .pipe(Effect.flip);
      assert.equal(rolledBackFreshDecision._tag, "MarketingCanonicalNotFoundError");
      const reapprovalInput = {
        requestAuthority: owner,
        selection: environment.selection,
        decisionId: decisionAId,
        canonicalKey: MarketingCanonicalKey.make("audit/approval/object-claim-a"),
        expectedVersion: MarketingExpectedVersion.make(2),
        idempotencyKey: MarketingIdempotencyKey.make("audit-object-claim-reapprove-a"),
        subject: subjectA,
        previousTransition: { kind: "review" as const, reference: rereviewedA.review },
        action: "approve" as const,
        rationale: "Reuse the claimed decision object",
      };
      const reapprovedA = yield* environment.service.recordApprovalTransition(reapprovalInput);
      const repeatedReapproval =
        yield* environment.service.recordApprovalTransition(reapprovalInput);
      assert.equal(reapprovedA.aggregateId, requestedA.aggregateId);
      assert.equal(
        repeatedReapproval.decision.revision.revisionId,
        reapprovedA.decision.revision.revisionId,
      );

      const databasePath = organizationWorkspaceDatabasePath(
        environment.stateRoot,
        environment.selection.organizationId,
      );
      const database = new NodeSqlite.DatabaseSync(databasePath);
      const claims = database
        .prepare(
          `SELECT object_kind AS objectKind, object_id AS objectId
           FROM auldric_marketing_audit_object_claims
           WHERE workspace_id = ? AND aggregate_id = ?
           ORDER BY object_kind`,
        )
        .all(environment.selection.workspaceId, requestedA.aggregateId);
      assert.deepEqual(claims, [
        { objectKind: "decision", objectId: decisionAId },
        { objectKind: "review", objectId: reviewAId },
      ]);
      assert.throws(
        () =>
          database
            .prepare(
              `UPDATE auldric_marketing_audit_object_claims
               SET object_id = ?
               WHERE workspace_id = ? AND aggregate_id = ? AND object_kind = 'review'`,
            )
            .run(reviewBId, environment.selection.workspaceId, requestedA.aggregateId),
        /Marketing audit object claims are immutable/u,
      );
      assert.throws(
        () =>
          database
            .prepare(
              `DELETE FROM auldric_marketing_audit_object_claims
               WHERE workspace_id = ? AND aggregate_id = ? AND object_kind = 'decision'`,
            )
            .run(environment.selection.workspaceId, requestedA.aggregateId),
        /Marketing audit object claims are immutable/u,
      );
      database.close();
    }),
  );

  it.effect("serializes cross-object approval forks and distinct initial review claims", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now.epochMilliseconds);
      const environment = makeEnvironment(130);
      const owner = authority(130, "approver");
      const editor = authority(131, "editor");
      const reviewer = authority(132, "reviewer");
      yield* environment.workspaceStore.bootstrap({
        requestAuthority: owner,
        selection: environment.selection,
        idempotencyKey: MarketingIdempotencyKey.make("audit-fork-bootstrap"),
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
      const permissiveFallback: MarketingCanonicalRegistry = {
        validatePayload: (_context, payload) => Effect.succeed(payload),
        projectFacts: () => Effect.succeed([]),
        validateDefinition: () => Effect.void,
        validateRenderer: () => Effect.void,
      };
      const untrustedCanonicalStore = makeMarketingCanonicalStore({
        workspaceStore: environment.workspaceStore,
        registry: makeMarketingCanonicalRegistryWithSchemaHandlers({
          handlers: [marketingAuditCanonicalSchemaHandler],
          fallback: permissiveFallback,
        }),
        authorize: makeMarketingRoleAuthorization<TestAuthority>().authorizeCanonical,
      });

      const artifactId = MarketingArtifactId.make(`mart_${uuid(140)}`);
      const artifact = yield* environment.canonicalStore.write({
        requestAuthority: editor,
        selection: environment.selection,
        object: { kind: "artifact", id: artifactId },
        canonicalKey: MarketingCanonicalKey.make("artifacts/cross-object-fork"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-fork-artifact"),
        schema: {
          key: MarketingCanonicalRegistryKey.make("artifact/basic"),
          version: MarketingCanonicalVersion.make(1),
        },
        payload: { title: "Fork proof" },
      });
      const subject = {
        artifactId,
        revision: { revisionId: artifact.revisionId, version: artifact.version },
      };
      const reviewId = MarketingReviewId.make(`mrev_${uuid(141)}`);
      const requested = yield* environment.service.recordReviewTransition({
        requestAuthority: editor,
        selection: environment.selection,
        reviewId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/cross-object-fork"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-fork-request"),
        subject,
        action: "request-review",
        rationale: "Review this artifact",
      });
      const rawApproveBeforeReviewedId = MarketingDecisionId.make(`mdec_${uuid(148)}`);
      const rawApproveBeforeReviewed = yield* untrustedCanonicalStore
        .write({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "decision", id: rawApproveBeforeReviewedId },
          canonicalKey: MarketingCanonicalKey.make("audit/approval/raw-before-reviewed"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-raw-before-reviewed"),
          schema: MARKETING_APPROVAL_TRANSITION_SCHEMA,
          payload: {
            format: "auldric-marketing-audit-v1",
            aggregateId: requested.aggregateId,
            aggregateVersion: requested.aggregateVersion + 1,
            kind: "approval-transition",
            action: "approve",
            capacity: "approver",
            beforeState: "reviewed",
            afterState: "approved",
            subject,
            previousTransition: { kind: "review", reference: requested.review },
            rationale: "A raw write must not skip review",
          },
          artifactReferences: [subject],
          reviewReferences: [requested.review],
        })
        .pipe(Effect.flip);
      assert.equal(rawApproveBeforeReviewed._tag, "MarketingCanonicalValidationError");
      if (rawApproveBeforeReviewed._tag === "MarketingCanonicalValidationError") {
        assert.equal(rawApproveBeforeReviewed.reason, "schema_reference_incompatible");
      }
      const completed = yield* environment.service.recordReviewTransition({
        requestAuthority: reviewer,
        selection: environment.selection,
        reviewId,
        canonicalKey: MarketingCanonicalKey.make("audit/review/cross-object-fork"),
        expectedVersion: MarketingExpectedVersion.make(1),
        idempotencyKey: MarketingIdempotencyKey.make("audit-fork-complete"),
        subject,
        previousTransition: { kind: "review", reference: requested.review },
        action: "complete-review",
        rationale: "Review complete",
      });
      const approvalBase = {
        requestAuthority: owner,
        selection: environment.selection,
        expectedVersion: MarketingExpectedVersion.make(0),
        subject,
        previousTransition: { kind: "review", reference: completed.review } as const,
        action: "approve" as const,
        rationale: "Approve the reviewed state",
      };
      const forkDecisionAId = MarketingDecisionId.make(`mdec_${uuid(142)}`);
      const forkDecisionBId = MarketingDecisionId.make(`mdec_${uuid(143)}`);
      const forkedApprovals = yield* Effect.all(
        [
          Effect.result(
            environment.service.recordApprovalTransition({
              ...approvalBase,
              decisionId: forkDecisionAId,
              canonicalKey: MarketingCanonicalKey.make("audit/approval/fork-a"),
              idempotencyKey: MarketingIdempotencyKey.make("audit-fork-approve-a"),
            }),
          ),
          Effect.result(
            environment.service.recordApprovalTransition({
              ...approvalBase,
              decisionId: forkDecisionBId,
              canonicalKey: MarketingCanonicalKey.make("audit/approval/fork-b"),
              idempotencyKey: MarketingIdempotencyKey.make("audit-fork-approve-b"),
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      assert.equal(forkedApprovals.filter((outcome) => outcome._tag === "Success").length, 1);
      const forkFailure = forkedApprovals.find((outcome) => outcome._tag === "Failure");
      assert.isDefined(forkFailure);
      if (forkFailure?._tag === "Failure") {
        assert.equal(forkFailure.failure._tag, "MarketingCanonicalConflictError");
        if (forkFailure.failure._tag === "MarketingCanonicalConflictError") {
          assert.equal(forkFailure.failure.reason, "audit_aggregate_stale");
        }
      }
      const raceDatabase = new NodeSqlite.DatabaseSync(
        organizationWorkspaceDatabasePath(
          environment.stateRoot,
          environment.selection.organizationId,
        ),
        { readOnly: true },
      );
      const decisionClaims = raceDatabase
        .prepare(
          `SELECT object_id AS objectId
           FROM auldric_marketing_audit_object_claims
           WHERE workspace_id = ? AND aggregate_id = ? AND object_kind = 'decision'`,
        )
        .all(environment.selection.workspaceId, completed.aggregateId) as unknown as ReadonlyArray<{
        readonly objectId: string;
      }>;
      raceDatabase.close();
      assert.equal(decisionClaims.length, 1);
      assert.include([forkDecisionAId, forkDecisionBId], decisionClaims[0]?.objectId);

      const staleFreshDecision = yield* environment.service
        .recordApprovalTransition({
          ...approvalBase,
          decisionId: MarketingDecisionId.make(`mdec_${uuid(144)}`),
          canonicalKey: MarketingCanonicalKey.make("audit/approval/stale-fresh-id"),
          idempotencyKey: MarketingIdempotencyKey.make("audit-fork-stale-fresh-id"),
        })
        .pipe(Effect.flip);
      assert.equal(staleFreshDecision._tag, "MarketingCanonicalConflictError");
      if (staleFreshDecision._tag === "MarketingCanonicalConflictError") {
        assert.equal(staleFreshDecision.reason, "audit_aggregate_stale");
      }

      const rawStale = yield* untrustedCanonicalStore
        .write({
          requestAuthority: owner,
          selection: environment.selection,
          object: { kind: "decision", id: MarketingDecisionId.make(`mdec_${uuid(149)}`) },
          canonicalKey: MarketingCanonicalKey.make("audit/approval/raw-stale-head"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("audit-raw-stale-head"),
          schema: MARKETING_APPROVAL_TRANSITION_SCHEMA,
          payload: {
            format: "auldric-marketing-audit-v1",
            aggregateId: completed.aggregateId,
            aggregateVersion: completed.aggregateVersion + 1,
            kind: "approval-transition",
            action: "approve",
            capacity: "approver",
            beforeState: "reviewed",
            afterState: "approved",
            subject,
            previousTransition: { kind: "review", reference: completed.review },
            rationale: "A raw stale head cannot fork the aggregate",
          },
          artifactReferences: [subject],
          reviewReferences: [completed.review],
        })
        .pipe(Effect.flip);
      assert.equal(rawStale._tag, "MarketingCanonicalValidationError");
      if (rawStale._tag === "MarketingCanonicalValidationError") {
        assert.equal(rawStale.reason, "schema_reference_incompatible");
      }

      const claimArtifactId = MarketingArtifactId.make(`mart_${uuid(145)}`);
      const claimArtifact = yield* environment.canonicalStore.write({
        requestAuthority: editor,
        selection: environment.selection,
        object: { kind: "artifact", id: claimArtifactId },
        canonicalKey: MarketingCanonicalKey.make("artifacts/distinct-claim-race"),
        expectedVersion: MarketingExpectedVersion.make(0),
        idempotencyKey: MarketingIdempotencyKey.make("audit-claim-artifact"),
        schema: {
          key: MarketingCanonicalRegistryKey.make("artifact/basic"),
          version: MarketingCanonicalVersion.make(1),
        },
        payload: { title: "Claim race" },
      });
      const claimSubject = {
        artifactId: claimArtifactId,
        revision: { revisionId: claimArtifact.revisionId, version: claimArtifact.version },
      };
      const claimOutcomes = yield* Effect.all(
        [
          Effect.result(
            environment.service.recordReviewTransition({
              requestAuthority: editor,
              selection: environment.selection,
              reviewId: MarketingReviewId.make(`mrev_${uuid(146)}`),
              canonicalKey: MarketingCanonicalKey.make("audit/review/claim-race-a"),
              expectedVersion: MarketingExpectedVersion.make(0),
              idempotencyKey: MarketingIdempotencyKey.make("audit-claim-race-a"),
              subject: claimSubject,
              action: "request-review",
              rationale: "Claim once",
            }),
          ),
          Effect.result(
            environment.service.recordReviewTransition({
              requestAuthority: editor,
              selection: environment.selection,
              reviewId: MarketingReviewId.make(`mrev_${uuid(147)}`),
              canonicalKey: MarketingCanonicalKey.make("audit/review/claim-race-b"),
              expectedVersion: MarketingExpectedVersion.make(0),
              idempotencyKey: MarketingIdempotencyKey.make("audit-claim-race-b"),
              subject: claimSubject,
              action: "request-review",
              rationale: "Claim once",
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      assert.equal(claimOutcomes.filter((outcome) => outcome._tag === "Success").length, 1);
      const claimFailure = claimOutcomes.find((outcome) => outcome._tag === "Failure");
      assert.isDefined(claimFailure);
      if (claimFailure?._tag === "Failure") {
        assert.equal(claimFailure.failure._tag, "MarketingCanonicalConflictError");
        if (claimFailure.failure._tag === "MarketingCanonicalConflictError") {
          assert.equal(claimFailure.failure.reason, "audit_subject_already_claimed");
        }
      }
    }),
  );
});
