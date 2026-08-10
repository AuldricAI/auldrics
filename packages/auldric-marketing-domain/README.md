# Auldric Marketing organization storage boundary

This package owns the issue #5 identity-routing and physical organization-database foundation, the
issue #6 role policy, and the issue #8 canonical Marketing content store. It does not authenticate
a request and cannot decode or mint a T3 actor.

The server composition root must instantiate `makeOrganizationWorkspaceStore` with an
`authorize(requestAuthority, requirement)` adapter. `requestAuthority` is generic so the adapter
can accept the server's opaque, request-scoped principal or invitation capability directly. The
adapter is the only trusted boundary: it must reject copied JSON, expired sessions, wrong
organizations, and insufficient roles, then return the canonical issuer and subject. Do not use a
contracts DTO, pairing subject, session ID, thread ID, device ID, or caller-supplied Marketing actor
ID as this authority.

The store asks for one explicit permission per lifecycle operation:

- `bootstrap-new-organization`
- `join-existing-organization`
- `resolve-workspace`
- `revoke-membership`
- `delete-workspace`
- `link-t3-reference`
- `mark-t3-reference-stale`
- `delete-t3-reference`
- `backfill-workspace`
- `rollback-provisioning`

Those lifecycle permissions remain unchanged by issue #8. `makeMarketingCanonicalStore` composes
over an already constructed organization store and asks a separate injected authorizer for an exact
content operation. The requirement carries the resolved Marketing actor and role, organization
selection, typed object identity, and canonical claim where relevant. The issue #6 role adapter
maps every exact canonical operation to list, read, fact-search, export, create, edit, save, review,
or approve. The canonical snapshot export is a real data-producing operation: it revalidates the
actor and role, reads all current heads, and returns exporter actor/role attribution while the same
membership lock remains held. Wire credentials and caller-created actor IDs are never accepted by
this package.

The canonical content store persists source, workflow-instance, plan, artifact, saved-output,
review, decision, and next-action heads in the resolved physical organization database. Every write
requires an expected version and idempotency key, creates an immutable revision, records the acting
Marketing actor and role-at-action plus typed schema/definition references, normalizes
source/review/decision revision edges, and returns a database read-back. Registered outputs use
their own identity and a registry-accepted renderer reference; they cannot target or overwrite an
artifact head. The schema and renderer registry is injected so issue #8 does not invent issue
#19's definition catalog.

The injected registry also derives a narrow set of typed projection facts from each validated
payload. Those facts are stored with, and made immutable by, the exact revision that produced them.
Authorized queries read only facts on current canonical heads from the resolved organization
database; revision history retains older facts. Callers cannot submit arbitrary fact keys or use
facts to mutate canonical heads. Issue #19 owns the concrete fact keys and rollup semantics.

Bootstrap is public only for a genuinely new organization. It generates or resolves the Marketing
actor ID inside the transaction and atomically rejects an existing organization before inserting
an actor or membership. Joining an existing organization is a separate operation and requires the
server to authorize an invitation or equivalent role capability. A new owner is an approver;
ordinary joins default to viewer. Exact invitation-bound roles, separate role administration,
last-approver protection, and per-operation membership locking prevent self-promotion and stale
role use. Approvers may revoke another membership, but non-members and insufficient roles receive
the same closed denial before workspace existence or organization binding is inspected. An exact,
server-held legacy-recovery grant may promote only its bound active actor when an upgraded
organization has zero approvers; ordinary request authority cannot invoke that recovery.

Each organization database has a hashed physical path and self-identifying schema. Migration is
strict: an empty database is v0, v0 advances through v1, v2, and v3, exact older versions upgrade
transactionally, exact v3 is repeatable, and forward, partial, or unidentified schemas fail closed.
The control database similarly upgrades exact v1 memberships to v2 with a non-privileged viewer
default and exact role-table validation. Pre-v3 canonical revisions receive the explicit
`legacy-unrecorded` role-at-action sentinel during migration, never a fabricated viewer or
privileged role; new writes accept only a current decoded workspace role. Resolution holds a
scoped lease around the open SQLite handle. All store factories for the same resolved state root
share one process-local
coordinator, so initialization, leases, and deletion locks cannot diverge when the composition root
creates multiple adapters. Deletion first records `deleting`, blocks new leases, drains existing
leases without polling, erases the database/WAL/SHM files, revokes memberships, and nulls every
retained T3 reference value. Failed-provision rollback uses the same exclusive drain: it records a
durable `rolled_back` intent, cannot be overwritten by the provisioning fiber, and can resume after
interruption. Completion atomically marks the organization and project deleted, revokes every
membership, fails the provisioning operation, and erases retained T3 reference values. The control
database retains those non-sensitive lifecycle and idempotency records to prevent either path from
reviving an old organization. A global actor mapping may remain because the same actor can belong
to another organization; the deleted organization's membership never remains active.

The deployment invariant is one live Auldric/T3 server process per state root. The shared
coordinator deliberately covers every store factory in that process without coupling different
roots; it is not an inter-process filesystem lock. Operators must never point two live server
processes at the same Auldric state root. Coordinators remain registered for the process lifetime;
that set is bounded by the server's configured Auldric state roots. They are not evicted because a
factory has no scoped shutdown signal that could prove every older adapter and lease is gone.

The server owns the production request-authority adapter and must revalidate its native session and
verified actor for every call. Issue #11 owns the full consequential audit model, and issue #19
owns exact workflow/artifact families, payload schemas, renderers, and rollup semantics. This
package supplies their fail-closed persistence seam without claiming those consumers are
implemented. Content never falls back to T3 `state.sqlite`, browser state, another organization, or
documentation.
