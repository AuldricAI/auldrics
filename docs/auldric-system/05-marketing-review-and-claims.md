# Marketing review and claims

## Review and provenance target

Every canonical Marketing decision and artifact revision records an immutable actor reference,
role, timestamp, and object version. Consequential review and approval transitions also bind exact
artifact and prior-transition references, source lineage, rationale, and before/after state. Author,
reviewer, and approver are structurally distinct capacities and receipts; one authorized role may
hold several capacities. Revocation prevents future action but does not rewrite policy-safe
historical provenance. Missing identity or authorization cannot produce an unattributed review or
approval.

T3 continues to own ordinary message authorship, Dev commands, tool approvals, and runtime receipts.
Auldric does not create a parallel generic command, identity, or execution audit system.

## Implemented package boundary

The Marketing domain now defines one exhaustive review policy:

- an author requests review from `draft` to `in-review`;
- a reviewer requests changes or completes review from `in-review`;
- an author resubmits an exact replacement artifact revision from `changes-requested` to
  `in-review` on the same review object, retaining the preceding change request and old subject;
- an approver approves or rejects from `reviewed`, and may reopen an approved or rejected subject;
- roles may hold multiple capacities; the policy does not invent separation-of-duties rules.

Review and approval transitions target one exact immutable artifact revision. A subject-scoped
aggregate serializes review and decision objects behind one exact predecessor and monotonic
version. Immutable two-way claims bind exactly one review object and at most one decision object to
that aggregate, while preventing either object from being claimed by another aggregate. The
aggregate head, object and permanent old/new subject claims, canonical revision, idempotency
receipt, and role receipt commit in one immediate transaction. Stale or concurrent forks therefore
cannot take another aggregate's review or select a new decision ID. Audit schema keys are reserved
by the canonical store and require a module-private service capability, so neither the exported
registry handler nor a generic canonical write can mint a transition.

After reopening, the same aggregate may pass through requested changes, resubmission, and another
completed review before the claimed decision records the final approval or rejection. The atomic
head, rather than adjacency to the reopen receipt, proves that chain.

Claimed review and decision objects also remain reserved for their matching audit schema and
aggregate. A transaction-bound plan check and an exact schema trigger prevent a permissive generic
registry fallback from appending a non-audit revision.

Transitions persist with exact prior-transition and source references, expected object versions,
idempotency, normalized rationale, and schema v5 child seals. Actor, role-at-action, and time come
only from the authorized canonical database read-back. Verified artifact authorship and decision
provenance require an authority-bound exact store read; a caller-provided record can produce only
an explicitly unverified display. A revoked identity therefore cannot finish a read-then-write
operation, and missing identity cannot leave an unattributed approval.

Historical records retain only the opaque Marketing actor ID, role-at-action, and immutable time.
A current teammate label is an injected display projection, not stored identity truth. Revoked,
deleted, and unavailable actors display as a former or unavailable teammate; a migrated
`legacy-unrecorded` role remains historical provenance and is never approval proof.

This is a package-level persistence and policy capability. No production Marketing RPC, workflow,
or UI consumes it yet, and no T3 Dev receipt, coding approval, session, or command path changed.

## Claims rule

Today, public copy must not claim that this repository ships an Auldric Marketing workspace. After
implementation, a material claim is publishable only when the exact user path has current proof and
the claim names its boundary accurately.

Never claim unsupported autonomy, unlimited model usage, guaranteed growth or revenue, broad
connector action coverage, complete closed-loop measurement, instant strategy without sources, or
saved/reviewed state that lacks canonical read-back.

Before publication, verify:

- the exact capability is reachable by a new authorized user;
- source, assumption, review, and failure states are visible;
- persistence and organization isolation are proved where claimed;
- provider, access, connector, price, distribution, and availability language matches current fact;
- the claim does not turn planned work or donor evidence into product truth.

Issue #3 owns identity decisions and #27 owns the public surface. This file supplies claims safety,
not branding or distribution authority.
