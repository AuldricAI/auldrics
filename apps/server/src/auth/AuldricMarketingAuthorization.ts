import { makeMarketingRoleAuthorization } from "@auldric/marketing-domain/authorization";
import {
  makeMarketingCanonicalStore,
  type MarketingCanonicalAuthorizationRequirement,
  type MarketingCanonicalRegistry,
  type MarketingCanonicalStore,
} from "@auldric/marketing-domain/canonical-store";
import { MarketingCanonicalAuthorizationError } from "@auldric/marketing-domain/canonical-errors";
import { MarketingActorResolutionError } from "@auldric/marketing-domain/errors";
import {
  type MarketingActorId,
  T3ActorIssuer,
  T3ActorSubject,
  type MarketingWorkspaceRole,
  type MarketingWorkspaceSelection,
} from "@auldric/marketing-domain/identity";
import {
  makeOrganizationWorkspaceStore,
  type MarketingAuthorizedActorIdentity,
  type MarketingRoleAdministrationRequirement,
  type MarketingWorkspaceAuthorizationRequirement,
  type OrganizationWorkspaceStore,
} from "@auldric/marketing-domain/workspace-store";
import type { AuthSessionId, EnvironmentSessionPrincipalShape } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as AuldricMarketingStateRoot from "./AuldricMarketingStateRoot.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";

declare const AuldricMarketingRequestAuthorityTypeId: unique symbol;

/**
 * Empty, server-created request capability. Its session and invitation state live only in this
 * service's WeakMap, so copied JSON and cached WebSocket principals are not Marketing authority.
 */
export interface AuldricMarketingRequestAuthority {
  readonly [AuldricMarketingRequestAuthorityTypeId]: true;
}

interface InvitationGrant {
  readonly selection: MarketingWorkspaceSelection;
  readonly role: MarketingWorkspaceRole;
}

interface RoleRecoveryGrant {
  readonly selection: MarketingWorkspaceSelection;
  readonly targetMarketingActorId: MarketingActorId;
}

interface AuthorityState {
  readonly sessionId: AuthSessionId;
  readonly invitation?: InvitationGrant;
  readonly roleRecovery?: RoleRecoveryGrant;
  expectedActor?: { readonly issuer: string; readonly subject: string };
}

const decodeT3ActorIssuer = Schema.decodeUnknownEffect(T3ActorIssuer);
const decodeT3ActorSubject = Schema.decodeUnknownEffect(T3ActorSubject);

function sameSelection(
  left: MarketingWorkspaceSelection,
  right: MarketingWorkspaceSelection,
): boolean {
  return (
    left.organizationId === right.organizationId &&
    left.projectId === right.projectId &&
    left.workspaceId === right.workspaceId
  );
}

function rejected(): MarketingActorResolutionError {
  return new MarketingActorResolutionError({ reason: "request_authority_rejected" });
}

export class AuldricMarketingAuthorization extends Context.Service<
  AuldricMarketingAuthorization,
  {
    readonly bindPrincipal: (
      principal: Pick<EnvironmentSessionPrincipalShape, "sessionId">,
    ) => AuldricMarketingRequestAuthority;
    /** Called only after a server-side invitation system validates the exact grant. */
    readonly bindTrustedInvitation: (input: {
      readonly principal: Pick<EnvironmentSessionPrincipalShape, "sessionId">;
      readonly selection: MarketingWorkspaceSelection;
      readonly role: MarketingWorkspaceRole;
    }) => AuldricMarketingRequestAuthority;
    /** Called only after an operator validates recovery for an exact legacy membership. */
    readonly bindTrustedRoleRecovery: (input: {
      readonly principal: Pick<EnvironmentSessionPrincipalShape, "sessionId">;
      readonly selection: MarketingWorkspaceSelection;
      readonly targetMarketingActorId: MarketingActorId;
    }) => AuldricMarketingRequestAuthority;
    readonly workspaceStore: Effect.Effect<
      OrganizationWorkspaceStore<AuldricMarketingRequestAuthority>,
      AuldricMarketingStateRoot.AuldricMarketingStateRootError
    >;
    readonly makeCanonicalStore: (
      registry: MarketingCanonicalRegistry,
    ) => Effect.Effect<
      MarketingCanonicalStore<AuldricMarketingRequestAuthority>,
      AuldricMarketingStateRoot.AuldricMarketingStateRootError
    >;
  }
>()("t3/auth/AuldricMarketingAuthorization") {}

export const make = Effect.gen(function* () {
  const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const stateRoot = yield* AuldricMarketingStateRoot.AuldricMarketingStateRoot;
  const authorityStates = new WeakMap<object, AuthorityState>();

  const bind = (
    principal: Pick<EnvironmentSessionPrincipalShape, "sessionId">,
    grants?: { readonly invitation?: InvitationGrant; readonly roleRecovery?: RoleRecoveryGrant },
  ): AuldricMarketingRequestAuthority => {
    const authority = Object.freeze({}) as AuldricMarketingRequestAuthority;
    authorityStates.set(authority, {
      sessionId: principal.sessionId,
      ...(grants?.invitation === undefined ? {} : { invitation: grants.invitation }),
      ...(grants?.roleRecovery === undefined ? {} : { roleRecovery: grants.roleRecovery }),
    });
    return authority;
  };

  const resolveActor = Effect.fn("AuldricMarketingAuthorization.resolveActor")(function* (
    authority: AuldricMarketingRequestAuthority,
  ): Effect.fn.Return<MarketingAuthorizedActorIdentity, MarketingActorResolutionError> {
    const state = authorityStates.get(authority);
    if (state === undefined) return yield* rejected();
    const actor = yield* environmentAuth.resolveVerifiedActor(state.sessionId).pipe(
      Effect.mapError(rejected),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(rejected()),
          onSome: Effect.succeed,
        }),
      ),
    );
    if (
      state.expectedActor !== undefined &&
      (state.expectedActor.issuer !== actor.issuer || state.expectedActor.subject !== actor.subject)
    ) {
      return yield* rejected();
    }
    state.expectedActor = { issuer: actor.issuer, subject: actor.subject };
    const [issuer, subject] = yield* Effect.all([
      decodeT3ActorIssuer(actor.issuer),
      decodeT3ActorSubject(actor.subject),
    ]).pipe(Effect.mapError(rejected));
    return { issuer, subject };
  });

  const authorizeWorkspace = (
    authority: AuldricMarketingRequestAuthority,
    requirement: MarketingWorkspaceAuthorizationRequirement,
  ) =>
    Effect.gen(function* () {
      const state = authorityStates.get(authority);
      if (state === undefined) return yield* rejected();
      if (requirement.permission === "join-existing-organization") {
        if (
          state.invitation === undefined ||
          requirement.requestedRole === undefined ||
          state.invitation.role !== requirement.requestedRole ||
          !sameSelection(state.invitation.selection, requirement.selection)
        ) {
          return yield* rejected();
        }
      } else if (
        requirement.permission !== "bootstrap-new-organization" &&
        requirement.permission !== "resolve-workspace" &&
        requirement.permission !== "revoke-membership"
      ) {
        // Privileged #5 lifecycle handlers need their own explicit server capability.
        return yield* rejected();
      }
      return yield* resolveActor(authority);
    });

  const authorizeRoleAdministration = (
    authority: AuldricMarketingRequestAuthority,
    requirement: MarketingRoleAdministrationRequirement,
  ) => {
    const state = authorityStates.get(authority);
    if (
      requirement.operation === "recover-legacy-approver" &&
      (state?.roleRecovery === undefined ||
        state.roleRecovery.targetMarketingActorId !== requirement.targetMarketingActorId ||
        !sameSelection(state.roleRecovery.selection, requirement.selection))
    ) {
      return Effect.fail(rejected());
    }
    return resolveActor(authority);
  };

  const workspaceStore = stateRoot.resolve.pipe(
    Effect.map((resolvedStateRoot) =>
      makeOrganizationWorkspaceStore<AuldricMarketingRequestAuthority>({
        stateRoot: resolvedStateRoot,
        authorize: authorizeWorkspace,
        authorizeRoleAdministration,
      }),
    ),
  );

  const authorizeCanonical = (
    roleAuthorization: ReturnType<
      typeof makeMarketingRoleAuthorization<AuldricMarketingRequestAuthority>
    >,
    authority: AuldricMarketingRequestAuthority,
    requirement: MarketingCanonicalAuthorizationRequirement,
  ) =>
    resolveActor(authority).pipe(
      Effect.mapError(
        () => new MarketingCanonicalAuthorizationError({ reason: "content_operation_denied" }),
      ),
      Effect.andThen(roleAuthorization.authorizeCanonical(authority, requirement)),
    );

  return AuldricMarketingAuthorization.of({
    bindPrincipal: (principal) => bind(principal),
    bindTrustedInvitation: ({ principal, selection, role }) =>
      bind(principal, { invitation: { selection, role } }),
    bindTrustedRoleRecovery: ({ principal, selection, targetMarketingActorId }) =>
      bind(principal, { roleRecovery: { selection, targetMarketingActorId } }),
    workspaceStore,
    makeCanonicalStore: (registry) =>
      workspaceStore.pipe(
        Effect.map((resolvedWorkspaceStore) => {
          const roleAuthorization =
            makeMarketingRoleAuthorization<AuldricMarketingRequestAuthority>();
          return makeMarketingCanonicalStore({
            workspaceStore: resolvedWorkspaceStore,
            registry,
            authorize: (authority, requirement) =>
              authorizeCanonical(roleAuthorization, authority, requirement),
          });
        }),
      ),
  });
});

export const layer = Layer.effect(AuldricMarketingAuthorization, make);
