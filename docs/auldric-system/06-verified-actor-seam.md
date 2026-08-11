# Verified T3 actor seam

## Decision

Auldric Marketing consumes a server-created, request-scoped authority from its server adapter. The
adapter starts with the native T3 session id and resolves server-private actor provenance only when
a Marketing operation needs authorization. It does not authenticate users, decode a client
identity claim, accept an actor id in an operation payload, or treat possession of a T3 session as
Marketing workspace membership.

The capability has one current provenance:

```text
source: t3-connect
assurance: relay-signed-dpop
issuer: <normalized verified relay issuer>
subject: <relay-verified cloud user subject>
```

The `(issuer, subject)` tuple is an identity reference, not a credential, role, organization id,
workspace id, or generic T3 permission. The issuer is normalized by native T3 relay verification;
the tuple prevents the same subject from colliding across first-party or self-hosted relays. The
organization store maps this trusted reference to organization, workspace, and current membership
role records; the issue #6 adapter authorizes every Marketing operation after that mapping.

## Trust path

1. Native T3 keeps its installed relay configuration and mint-key behavior. Separately, Marketing
   fetches typed `/.well-known/t3-connect-relay` metadata directly from the server-configured HTTPS
   origin with redirects disabled, canonicalizes the Ed25519 key and issuer, and requires the
   values forwarded by web, mobile, or CLI linking to match. A caller-supplied user or key is never
   a Marketing actor or Marketing root of trust. Missing, malformed, or mismatched metadata does
   not break native Connect; it leaves the native link installed without a Marketing epoch.
2. Native T3 Connect verifies the installed-key mint proof, including issuer, audience,
   environment, lifetime, exact scope, replay guards, and DPoP key binding. Only when the installed
   link also matched the independent metadata anchor may the proof's `sub` become a Marketing actor
   subject. The installed cloud-user value remains native link bookkeeping and cannot create or
   carry Marketing authority by itself.
3. The environment signs a versioned T3 Connect provenance envelope containing the normalized
   issuer and verified subject with an environment-only secret. Marketing must never authorize by
   parsing that envelope.
4. The one-time pairing grant remains bound to the verified DPoP key.
5. Native T3 session issuance creates a native session, then binds its opaque `AuthSessionId` to
   the signed carrier in Auldric's dedicated `auth-provenance.sqlite` sidecar. A successful bind
   returns that credential. Any provenance failure revokes and withholds the original session and
   token, then issues a different, fresh `cloud-connect` session with no sidecar row or Marketing
   authority. A native pairing persistence failure is never retried through this fallback. T3's
   `state.sqlite` schema stays byte-for-byte native.
6. Native T3 HTTP and WebSocket authentication does not load Marketing actor provenance. A
   server-only revalidation method, called only by the Marketing authorization adapter, checks the
   native session is active, unexpired, unrevoked, and DPoP-authenticated, rereads all current
   native Connect link secrets and their local epoch, then checks the exact sidecar schema, carrier
   MAC, link fingerprint and generation, and session binding. WebSocket-ticket issuance accepts
   only the authenticated session id; it cannot accept or forward a caller-supplied actor. Every
   Marketing operation on an established socket must call the revalidation method rather than
   trust the upgrade-time principal.
7. A Marketing server adapter may turn the request principal into its private authorization
   capability. Domain APIs receive that capability, not client-supplied actor, organization,
   membership, or role claims.

Signed mint and health `jti` and nonce values are never used as secret-store path components. The
server domain-separates and SHA-256 hashes each value into a fixed ASCII filename before the atomic
replay guard write. Traversal strings, absolute paths, separators, Unicode aliases, NUL-like input,
and oversized identifiers therefore remain contained inside the native secret directory.

The access-token and WebSocket payloads are readable by their holder, as normal signed tokens are.
They contain only the legacy Connect subject and server session id, not relay issuer or subject.
The environment validates the token without loading private actor provenance into the generic
request principal. The Marketing adapter keeps only the authenticated session id in its private
capability and loads provenance when a Marketing operation requires authorization. Pairing lists,
session lists, events, and error messages also redact the private carrier.

## Dedicated sidecar and lifecycle

The sidecar lives below the dedicated Auldric Marketing state root, never below or through T3's
`state.sqlite`. Its auth overlay owns only these exact namespaced objects:

- `auldric_marketing_auth_schema`
- `auldric_marketing_auth_cloud_link`
- `auldric_marketing_auth_session_actor`

The server-owned `AuldricMarketingStateRoot` boundary captures the configured path without touching
disk during ordinary Dev startup. A Marketing operation resolves and validates it lazily; only a
successful actor-sidecar initialization is cached, so a repaired root can be retried without a
server restart. The actor sidecar and organization-workspace adapter consume the same root
boundary; neither opens Marketing storage through T3's native SQLite client. The canonical root
must be disjoint from the native state directory and database in both containment directions, so a
native ancestor such as the T3 base directory or filesystem root is also rejected before writes.
The database, WAL, and shared-memory paths are each checked before every open or chmod: dangling or
ordinary symlinks, non-regular files, orphan journals, and realpath or inode aliases to native T3
state fail closed. New dedicated roots receive a restrictive regular-file marker and mode; an
explicitly configured pre-existing operator directory is not chmod'd unless it already contains
the exact Auldric marker. Sidecar database, WAL, and shared-memory files use restrictive modes
where the platform supports them.

Native T3 migrations must complete before the sidecar may initialize. An empty auth namespace is
created directly at exact version 2. The only upgrade is an exact version-1 schema to version 2;
that migration removes the former carrier-bearing link and every prior session binding instead of
preserving authority derived from caller-forwarded configuration. Existing partial, forward,
extra, triggered, or otherwise corrupt auth schema is validated without mutation and rejected.
Exact normalized `sqlite_schema` SQL, `STRICT` tables, checks, columns, primary-key indexes, ledger
row, version, and fingerprint are all required. Other future Auldric overlays may coexist because
auth validation is limited to the `auldric_marketing_auth_` namespace.

The version-2 active cloud link is actorless. It stores one random generation plus canonical relay
URL, issuer, and a fingerprint of the complete current native Connect link material. The native
secret store separately holds the same generation and fingerprint and a 32-byte carrier-signing
secret. Trusted establishment alone may create that signer, while mint, bind, and resolve only read
an existing exact-length value and never recreate it. Link, mint, session bind, unlink, and relink
share one process-local coordinator for every factory resolving the same requested state root.
Every resolve rereads native link liveness and requires an exact native/sidecar epoch match.

An identical trusted reconciliation is a no-op for Marketing authority only when its normalized
link material, decoded epoch/fingerprint, exact-length signer, exact sidecar schema, and active-link
row all match. That health check runs under the same lifecycle coordinator; endpoint-runtime
persistence may still be refreshed. A missing database or active-link row, a repaired sidecar, a
corrupt signer, or changed link material enters normal teardown and establishes a fresh generation
and signer instead of preserving stale authority. Unknown sidecar corruption remains actorless
until the operator repairs or replaces it, after which an identical reconciliation can recover
without a server restart. Teardown removes the signer and epoch under the lifecycle coordinator
before sidecar invalidation or native link mutation. Unlink and CLI clear perform the same
signer-first tombstone. Sidecar invalidation is best-effort only after that durable native
tombstone: corrupt or unavailable Marketing storage cannot break native Connect, while stale rows
can no longer verify. A grant minted immediately before teardown cannot bind afterward, and an old
HTTP session or WebSocket ticket becomes actorless on the next Marketing revalidation.

Restoring the six prior native link-material values and old epoch does not restore an actor because
the removed signer is independent of that snapshot. Restoring the entire native secret store and
the old sidecar restores the old local security state; that is the local-administrator boundary and
requires the operator to quarantine or delete the restored Marketing sidecar before reconnecting.

## Marketing roles and operation checks

The production composition uses an empty server-created capability backed by a `WeakMap`. Copying
or serializing it loses authority. Its native `AuthSessionId` and any trusted invitation grant stay
server-side. Every organization resolution and canonical-content authorization reloads the native
session and sidecar actor; a cached HTTP or WebSocket principal is never sufficient by itself.

Membership roles are hierarchical and checked against an exact operation vocabulary:

| Role       | Allowed operation categories                                   |
| ---------- | -------------------------------------------------------------- |
| `viewer`   | list, read, fact search, export                                |
| `editor`   | viewer operations plus create, edit, and save                  |
| `reviewer` | editor operations plus create or revise a review               |
| `approver` | reviewer operations plus create or revise an approval decision |

Every one of issue #8's canonical operations has one explicit category. A new organization owner
is an approver. A normal join is a viewer unless a server-held invitation capability binds the
exact organization, workspace, and requested role; a client cannot select its own role. Role
administration is a separate injected capability and does not expand issue #5's lifecycle
permission vocabulary. An approver may revoke a membership, but membership and approver authority
are established before inspecting workspace existence or organization bindings. Unauthorized
probes therefore receive one closed rejection. Demoting or revoking the last active approver fails
closed.

The control schema migration maps every legacy membership to `viewer`, never to a privileged role.
If that leaves an upgraded organization with zero approvers, recovery requires a distinct
server-held capability bound to the exact workspace and active target actor; the target must be the
request actor and recovery is rejected once any active approver exists. Ordinary principals and
invitation grants cannot self-promote through this path. The schema validates the exact membership
table and rejects added views or triggers. Role values are decoded on every lookup. Resolution
holds a state-root-scoped membership lock through authorization and the canonical database
operation, so reassignment or revocation cannot split an operation between two role states.
Consequential canonical writes store an immutable actor-role snapshot beside the revision; later
role changes do not rewrite history. Pre-#6 revisions are explicitly migrated as
`legacy-unrecorded`, never falsely labelled `viewer` or a privileged role. Canonical snapshot
export is also data-producing rather than a detached permission check: it reads current heads and
returns exporter actor/role attribution while the same lock is held. Issue #11 still owns the
broader rationale, before/after state, and cross-system audit model.

## Fail-closed cases

| Session or surface                                                                 | Verified Marketing actor                      |
| ---------------------------------------------------------------------------------- | --------------------------------------------- |
| New relay-verified, DPoP-bound T3 Connect session                                  | Present; server-side only                     |
| Legacy `cloud-connect` session                                                     | Absent                                        |
| Local browser, desktop bootstrap, pairing, CLI, or bearer session                  | Absent                                        |
| Copied namespaced subject without the environment signature                        | Absent                                        |
| Signed subject exchanged without its bound DPoP proof                              | Exchange rejected or actor absent             |
| Wrong relay subject, environment, issuer, audience, scope, lifetime, nonce, or key | Mint rejected                                 |
| Missing, redirected, malformed, or mismatched relay trust metadata                 | Native link allowed; no Marketing actor       |
| Revoked or expired parent session                                                  | Request and WebSocket authentication rejected |
| Missing, partial, forward, tampered, or unavailable auth sidecar                   | Actor absent; Marketing fails closed          |
| Missing/corrupt native link epoch or older native-link rollback                    | Actor absent; old state cannot resurrect it   |
| Unlinked or relinked cloud identity / stale generation                             | Actor absent; old grant cannot bind           |
| Hosted static Marketing route without a connected environment                      | No data access; actor absent                  |

An absent actor does not break Dev. It only prevents Marketing data reads, searches, exports,
writes, reviews, approvals, control operations, and administrative mutations. No operation may
fall back to a session id, device id, thread id, local account, URL parameter, cached membership,
or caller-provided actor, issuer, or subject.

## Migration and reconnect

Sessions created before this seam keep native T3 Dev access and first-party relay tracing. They do
not gain Marketing authority retroactively because their generic `cloud-connect` subject contains
no verified actor provenance.

To use Marketing after upgrading, the client must reconnect through the normal T3 Connect flow so
the relay issues a fresh proof and the environment creates a new DPoP-bound session. Do not rewrite
old sessions, infer an actor from the installed environment account, or copy the current linked user
onto existing clients. Those shortcuts would turn environment state into request identity.

There is deliberately no T3 migration and no native actor field. Existing rows remain native T3
rows and client-visible subjects remain `cloud-connect`. Once a fresh DPoP session binding exists,
the Marketing adapter resolves it and the organization membership and role lookup determines
access. Removing the T3 identity, active cloud link, or Marketing membership must make the next
operation fail; it must not wait for cached UI state to expire.

## Surface and ownership impact

- Web, desktop, mobile, local, relay, and tunnel clients continue to use native T3 authentication
  and connection behavior. Web/mobile relay configuration and CLI reconciliation use the same
  typed request as before. Native Connect remains available when Marketing trust or storage is
  unavailable; production Marketing authority additionally requires matching trust metadata and a
  healthy isolated sidecar.
- HTTP and WebSocket authentication carry the same native session identity but neither loads nor
  exposes Marketing actor provenance; the Marketing adapter revalidates it per operation.
- Native Dev scopes, provider adapters, sessions, commands, events, transport, and data are
  unchanged.
- The public hosted route is presentation-only until a connected environment authenticates the
  request and exposes Marketing RPC capability.
- The current T3 Connect ingress supports one active cloud identity link per environment. These
  role checks prove policy for every role, but do not yet prove simultaneous multi-user ingress on
  one environment.
- Marketing credentials, memberships, and roles must never grant Dev, Connect, relay, device,
  provider, tool, terminal, Git, preview, or orchestration permission.

**Decision:** independently anchor Marketing actor authority from typed metadata at the exact
configured HTTPS origin without replacing native T3's installed-key Connect behavior; use a
trusted native T3 Connect proof and session path to create a request-scoped verified actor
capability, bind it in an isolated exact-schema Auldric sidecar, and revalidate native link
liveness plus the sidecar per Marketing operation. Subject strings are private provenance carriers
and diagnostics only.

**Next action:** expose this server-owned authority only through the bounded Marketing RPC and
invitation consumers that own their wire contracts, then prove the complete new-user path in the
Marketing UI.

**Parked until:** simultaneous multi-user ingress, production invitation issuance, general
full-text search, rendered/share export, and the download UI remain consumers or upstream
dependencies; the implemented canonical snapshot export does not pretend those product paths
exist. Opening the upstream verified-actor proposal is separately
blocked on explicit user permission; no upstream issue or pull request currently exists.
Local-only Marketing identity remains parked because T3 exposes no equivalent verified human actor
for local sessions.
