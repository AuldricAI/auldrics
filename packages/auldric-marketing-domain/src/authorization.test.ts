// @effect-diagnostics nodeBuiltinImport:off - role tests use disposable organization databases.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  makeMarketingRoleAuthorization,
  marketingCanonicalOperationCategory,
  marketingWorkspaceRoleAllows,
  type MarketingWorkspaceContentOperation,
} from "./authorization.ts";
import {
  type MarketingCanonicalContentOperation,
  MarketingCanonicalKey,
  MarketingCanonicalRegistryKey,
  MarketingCanonicalVersion,
  MarketingExpectedVersion,
} from "./canonical.ts";
import { MarketingCanonicalAuthorizationError } from "./canonicalErrors.ts";
import { makeMarketingCanonicalStore, type MarketingCanonicalRegistry } from "./canonicalStore.ts";
import {
  MarketingIdempotencyKey,
  MarketingOrganizationId,
  MarketingProjectId,
  MarketingSourceId,
  MarketingWorkspaceId,
  T3ActorIssuer,
  T3ActorSubject,
  type MarketingWorkspaceRole,
  type MarketingWorkspaceSelection,
} from "./identity.ts";
import { MarketingActorResolutionError } from "./errors.ts";
import {
  makeOrganizationWorkspaceStore,
  type MarketingAuthorizedActorIdentity,
  type MarketingWorkspaceAuthorizationRequirement,
} from "./workspaceStore.ts";

const roots: string[] = [];
const isMarketingCanonicalAuthorizationError = Schema.is(MarketingCanonicalAuthorizationError);
const permissiveRegistry: MarketingCanonicalRegistry = {
  validatePayload: (_context, payload) => Effect.succeed(payload as Schema.Json),
  projectFacts: () => Effect.succeed([]),
  validateDefinition: () => Effect.void,
  validateRenderer: () => Effect.void,
};

afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { force: true, recursive: true });
});

function uuid(seed: number): string {
  return `323e4567-e89b-42d3-a456-${String(seed).padStart(12, "0")}`;
}

function selection(seed: number): MarketingWorkspaceSelection {
  return {
    organizationId: MarketingOrganizationId.make(`morg_${uuid(seed)}`),
    projectId: MarketingProjectId.make(`mprj_${uuid(seed)}`),
    workspaceId: MarketingWorkspaceId.make(`mwsp_${uuid(seed)}`),
  };
}

declare const AuthorityTypeId: unique symbol;
interface Authority {
  readonly [AuthorityTypeId]: true;
}

interface Grant {
  readonly actor: MarketingAuthorizedActorIdentity;
  readonly organizationId?: MarketingOrganizationId;
  readonly invitedRole?: MarketingWorkspaceRole;
}

const grants = new WeakMap<object, Grant>();

function authority(seed: number, grant: Omit<Grant, "actor"> = {}): Authority {
  const value = {} as Authority;
  grants.set(value, {
    actor: {
      issuer: T3ActorIssuer.make("https://identity.t3.codes"),
      subject: T3ActorSubject.make(`role-user-${seed}`),
    },
    ...grant,
  });
  return value;
}

function makeStore(root: string) {
  const resolve = (
    requestAuthority: Authority,
    requirement:
      | MarketingWorkspaceAuthorizationRequirement
      | { readonly selection: MarketingWorkspaceSelection },
  ): Effect.Effect<Grant, MarketingActorResolutionError> => {
    const grant = grants.get(requestAuthority);
    if (
      grant === undefined ||
      (grant.organizationId !== undefined &&
        grant.organizationId !== requirement.selection.organizationId)
    ) {
      return Effect.fail<MarketingActorResolutionError>(
        new MarketingActorResolutionError({ reason: "request_authority_rejected" }),
      );
    }
    return Effect.succeed(grant);
  };
  return makeOrganizationWorkspaceStore<Authority>({
    stateRoot: root,
    authorize: (requestAuthority, requirement) =>
      resolve(requestAuthority, requirement).pipe(
        Effect.flatMap((grant) =>
          requirement.permission === "join-existing-organization" &&
          grant.invitedRole !== requirement.requestedRole
            ? Effect.fail(
                new MarketingActorResolutionError({ reason: "request_authority_rejected" }),
              )
            : Effect.succeed(grant.actor),
        ),
      ),
    authorizeRoleAdministration: (requestAuthority, requirement) =>
      resolve(requestAuthority, requirement).pipe(Effect.map((grant) => grant.actor)),
  });
}

const canonicalOperations: ReadonlyArray<MarketingCanonicalContentOperation> = [
  "list-canonical-inventory",
  "list-canonical-revisions",
  "query-canonical-facts",
  "export-canonical-snapshot",
  "read-canonical-object",
  "create-source",
  "edit-source",
  "create-workflow-instance",
  "edit-workflow-instance",
  "create-plan",
  "edit-plan",
  "create-artifact",
  "save-artifact-revision",
  "create-review",
  "record-review-revision",
  "resubmit-review-revision",
  "create-decision",
  "record-decision-revision",
  "create-next-action",
  "edit-next-action",
  "save-registered-output",
  "save-registered-output-revision",
];

const allowedCategories = {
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

describe("Marketing role authorization", () => {
  it("covers every canonical operation for every role with an explicit category", async () => {
    const roles: ReadonlyArray<MarketingWorkspaceRole> = [
      "viewer",
      "editor",
      "reviewer",
      "approver",
    ];
    assert.equal(canonicalOperations.length, 22);
    for (const role of roles) {
      for (const operation of canonicalOperations) {
        const category = marketingCanonicalOperationCategory(operation);
        assert.equal(
          marketingWorkspaceRoleAllows(role, category),
          allowedCategories[role].has(category),
          `${role} / ${operation}`,
        );
      }
      assert.equal(marketingWorkspaceRoleAllows(role, "export"), true, `${role} / export`);
    }
  });

  it.effect(
    "binds invited roles, applies reassignment immediately, and denies stale memberships",
    () =>
      Effect.gen(function* () {
        const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "auldric-role-matrix-"));
        roots.push(root);
        const store = makeStore(root);
        const roles = makeMarketingRoleAuthorization<Authority>();
        const canonicalStore = makeMarketingCanonicalStore({
          workspaceStore: store,
          registry: permissiveRegistry,
          authorize: roles.authorizeCanonical,
        });
        const workspaceSelection = selection(1);
        const ownerAuthority = authority(1, {
          organizationId: workspaceSelection.organizationId,
        });
        const owner = yield* store.bootstrap({
          requestAuthority: ownerAuthority,
          selection: workspaceSelection,
          idempotencyKey: MarketingIdempotencyKey.make("role-owner-bootstrap"),
        });
        assert.equal(owner.marketingRole, "approver");

        const viewerInvitation = authority(2, {
          organizationId: workspaceSelection.organizationId,
          invitedRole: "viewer",
        });
        const viewer = yield* store.join({
          requestAuthority: viewerInvitation,
          selection: workspaceSelection,
          role: "viewer",
        });
        const viewerAuthority = authority(2, {
          organizationId: workspaceSelection.organizationId,
        });

        assert.deepEqual(
          yield* canonicalStore.exportSnapshot({
            requestAuthority: viewerAuthority,
            selection: workspaceSelection,
          }),
          {
            format: "auldric-marketing-canonical-v1",
            selection: workspaceSelection,
            exportedByActorId: viewer.marketingActorId,
            exportedByRole: "viewer",
            records: [],
          },
        );
        assert.deepEqual(
          yield* canonicalStore.listInventory({
            requestAuthority: viewerAuthority,
            selection: workspaceSelection,
          }),
          [],
        );
        assert.deepEqual(
          yield* canonicalStore.queryFacts({
            requestAuthority: viewerAuthority,
            selection: workspaceSelection,
          }),
          [],
        );
        const viewerWrite = {
          requestAuthority: viewerAuthority,
          selection: workspaceSelection,
          object: { kind: "source" as const, id: MarketingSourceId.make(`msrc_${uuid(100)}`) },
          canonicalKey: MarketingCanonicalKey.make("sources/role-policy"),
          expectedVersion: MarketingExpectedVersion.make(0),
          idempotencyKey: MarketingIdempotencyKey.make("role-policy-write"),
          schema: {
            key: MarketingCanonicalRegistryKey.make("source/basic"),
            version: MarketingCanonicalVersion.make(1),
          },
          payload: { value: "authorized only after reassignment" },
        };
        const deniedViewerWrite = yield* canonicalStore.write(viewerWrite).pipe(Effect.flip);
        assert.isTrue(isMarketingCanonicalAuthorizationError(deniedViewerWrite));
        const deniedCreate = yield* roles
          .authorizeCanonical(viewerAuthority, {
            operation: "create-source",
            selection: workspaceSelection,
            resolvedMarketingActorId: viewer.marketingActorId,
            resolvedMarketingRole: "viewer",
          })
          .pipe(Effect.flip);
        assert.isTrue(isMarketingCanonicalAuthorizationError(deniedCreate));

        const reassigned = yield* store.assignMembershipRole({
          requestAuthority: ownerAuthority,
          selection: workspaceSelection,
          targetMarketingActorId: viewer.marketingActorId,
          role: "editor",
        });
        assert.equal(reassigned.marketingRole, "editor");
        const current = yield* store.resolve(
          { requestAuthority: viewerAuthority, selection: workspaceSelection },
          ({ marketingActorId, marketingRole }) =>
            Effect.succeed({ marketingActorId, marketingRole }),
        );
        yield* roles.authorizeCanonical(viewerAuthority, {
          operation: "create-source",
          selection: workspaceSelection,
          resolvedMarketingActorId: current.marketingActorId,
          resolvedMarketingRole: current.marketingRole,
        });
        const written = yield* canonicalStore.write(viewerWrite);
        assert.equal(written.actorRole, "editor");
        const editorExport = yield* canonicalStore.exportSnapshot({
          requestAuthority: viewerAuthority,
          selection: workspaceSelection,
        });
        assert.equal(editorExport.exportedByActorId, viewer.marketingActorId);
        assert.equal(editorExport.exportedByRole, "editor");
        assert.deepEqual(editorExport.records, [written]);

        yield* store.revokeMembership({
          requestAuthority: ownerAuthority,
          selection: workspaceSelection,
          targetMarketingActorId: viewer.marketingActorId,
        });
        const revokedRead = yield* canonicalStore
          .read({
            requestAuthority: viewerAuthority,
            selection: workspaceSelection,
            object: viewerWrite.object,
          })
          .pipe(Effect.flip);
        assert.equal(revokedRead._tag, "MarketingActorResolutionError");
        const revokedWrite = yield* canonicalStore
          .write({
            ...viewerWrite,
            expectedVersion: MarketingExpectedVersion.make(written.version),
            idempotencyKey: MarketingIdempotencyKey.make("revoked-role-policy-write"),
          })
          .pipe(Effect.flip);
        assert.equal(revokedWrite._tag, "MarketingActorResolutionError");
        const nonMemberAuthority = authority(3);
        const otherSelection = selection(2);
        // Production resolves the verified actor first; organization membership, not a caller grant,
        // must reject this actor when it crosses into the owner's selection.
        const otherAuthority = authority(4);
        yield* store.bootstrap({
          requestAuthority: otherAuthority,
          selection: otherSelection,
          idempotencyKey: MarketingIdempotencyKey.make("other-role-bootstrap"),
        });
        const copied = { ...viewerAuthority } as Authority;
        const deniedAuthorities = [
          ["revoked", viewerAuthority],
          ["non-member", nonMemberAuthority],
          ["other-organization", otherAuthority],
          ["copied", copied],
        ] as const;
        for (const [label, deniedAuthority] of deniedAuthorities) {
          const failure = yield* canonicalStore
            .exportSnapshot({
              requestAuthority: deniedAuthority,
              selection: workspaceSelection,
            })
            .pipe(Effect.flip);
          assert.equal(
            failure._tag,
            "MarketingActorResolutionError",
            `${label} / export-canonical-snapshot`,
          );
          for (const operation of canonicalOperations) {
            const operationFailure = yield* store
              .resolve(
                { requestAuthority: deniedAuthority, selection: workspaceSelection },
                ({ marketingActorId, marketingRole }) =>
                  roles.authorizeCanonical(deniedAuthority, {
                    operation,
                    selection: workspaceSelection,
                    resolvedMarketingActorId: marketingActorId,
                    resolvedMarketingRole: marketingRole,
                  }),
              )
              .pipe(Effect.flip);
            assert.equal(
              operationFailure._tag,
              "MarketingActorResolutionError",
              `${label} / ${operation}`,
            );
          }
        }
      }),
  );

  it.effect("rejects invitation role escalation and preserves a final approver", () =>
    Effect.gen(function* () {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "auldric-role-admin-"));
      roots.push(root);
      const store = makeStore(root);
      const workspaceSelection = selection(10);
      const ownerAuthority = authority(10, {
        organizationId: workspaceSelection.organizationId,
      });
      const owner = yield* store.bootstrap({
        requestAuthority: ownerAuthority,
        selection: workspaceSelection,
        idempotencyKey: MarketingIdempotencyKey.make("role-admin-bootstrap"),
      });
      const viewerInvitation = authority(11, {
        organizationId: workspaceSelection.organizationId,
        invitedRole: "viewer",
      });
      const escalation = yield* store
        .join({
          requestAuthority: viewerInvitation,
          selection: workspaceSelection,
          role: "approver",
        })
        .pipe(Effect.flip);
      assert.equal(escalation._tag, "MarketingActorResolutionError");

      const downgrade = yield* store
        .assignMembershipRole({
          requestAuthority: ownerAuthority,
          selection: workspaceSelection,
          targetMarketingActorId: owner.marketingActorId,
          role: "viewer",
        })
        .pipe(Effect.flip);
      assert.equal(downgrade._tag, "MarketingWorkspaceConflictError");
      if (downgrade._tag === "MarketingWorkspaceConflictError") {
        assert.equal(downgrade.reason, "last_active_approver_required");
      }
    }),
  );

  it.effect("serializes membership removal behind an in-flight export", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "auldric-role-race-"));
        roots.push(root);
        const store = makeStore(root);
        const workspaceSelection = selection(20);
        const ownerAuthority = authority(20, {
          organizationId: workspaceSelection.organizationId,
        });
        yield* store.bootstrap({
          requestAuthority: ownerAuthority,
          selection: workspaceSelection,
          idempotencyKey: MarketingIdempotencyKey.make("role-race-bootstrap"),
        });
        const viewerInvitation = authority(21, {
          organizationId: workspaceSelection.organizationId,
          invitedRole: "viewer",
        });
        const viewer = yield* store.join({
          requestAuthority: viewerInvitation,
          selection: workspaceSelection,
          role: "viewer",
        });
        const viewerAuthority = authority(21, {
          organizationId: workspaceSelection.organizationId,
        });
        const operationStarted = yield* Deferred.make<void>();
        const releaseOperation = yield* Deferred.make<void>();
        const revocationFinished = yield* Deferred.make<boolean>();
        const roles = makeMarketingRoleAuthorization<Authority>();
        const canonicalStore = makeMarketingCanonicalStore({
          workspaceStore: store,
          registry: permissiveRegistry,
          authorize: (requestAuthority, requirement) =>
            roles
              .authorizeCanonical(requestAuthority, requirement)
              .pipe(
                Effect.andThen(
                  requirement.operation === "export-canonical-snapshot"
                    ? Deferred.succeed(operationStarted, undefined).pipe(
                        Effect.andThen(Deferred.await(releaseOperation)),
                      )
                    : Effect.void,
                ),
              ),
        });

        const operation = yield* Effect.forkChild(
          canonicalStore.exportSnapshot({
            requestAuthority: viewerAuthority,
            selection: workspaceSelection,
          }),
        );
        yield* Deferred.await(operationStarted);
        const revocation = yield* Effect.forkChild(
          store
            .revokeMembership({
              requestAuthority: ownerAuthority,
              selection: workspaceSelection,
              targetMarketingActorId: viewer.marketingActorId,
            })
            .pipe(Effect.tap((revoked) => Deferred.succeed(revocationFinished, revoked))),
        );
        yield* Effect.yieldNow;
        assert.isTrue(Option.isNone(yield* Deferred.poll(revocationFinished)));

        yield* Deferred.succeed(releaseOperation, undefined);
        assert.deepEqual((yield* Fiber.join(operation)).records, []);
        assert.isTrue(yield* Fiber.join(revocation));
        assert.isTrue(yield* Deferred.await(revocationFinished));
        const stale = yield* canonicalStore
          .exportSnapshot({
            requestAuthority: viewerAuthority,
            selection: workspaceSelection,
          })
          .pipe(Effect.flip);
        assert.equal(stale._tag, "MarketingActorResolutionError");
      }),
    ),
  );
});
