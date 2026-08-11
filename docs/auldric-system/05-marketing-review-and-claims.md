# Marketing review and claims

## Review and provenance target

Every canonical Marketing decision, artifact revision, review transition, and approval records an
immutable actor reference, role, timestamp, object version, source lineage, rationale, and before/
after state. Author, reviewer, and approver remain distinct. Revocation prevents future action but
does not rewrite policy-safe historical provenance. Missing identity or authorization cannot produce
an unattributed review or approval.

T3 continues to own ordinary message authorship, Dev commands, tool approvals, and runtime receipts.
Auldric does not create a parallel generic command, identity, or execution audit system.

## Implemented package boundary

The Marketing domain now defines one exhaustive review policy:

- an author requests review from `draft` to `in-review`;
- a reviewer requests changes or completes review from `in-review`;
- an approver approves or rejects from `reviewed`, and may reopen an approved or rejected subject;
- roles may hold multiple capacities; the policy does not invent separation-of-duties rules.

Review and approval transitions target one exact immutable artifact revision. They persist through
the canonical organization store with exact prior-transition and source references, expected
versions, idempotency, normalized rationale, and schema v5 child seals. Actor, role-at-action, and
time come only from the authorized canonical database read-back. A revoked identity therefore
cannot finish a read-then-write operation, and missing identity cannot leave an unattributed
approval.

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
