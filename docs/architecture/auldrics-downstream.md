# Auldrics as a downstream T3 distribution

Status: accepted on 2026-08-12. GitHub decision: [#28](https://github.com/AuldricAI/auldrics/issues/28).

## Decision

Auldrics is a Marketing-first product built as a downstream distribution of T3 Code. T3 remains an
actively updated platform core rather than a donor snapshot or codebase to replace.

T3 owns provider execution, agents and sub-agents, streaming, sessions, tools, Connect, remote
transport, Git, terminal, preview, checkpoints, and the web, desktop, iOS, and Android foundations.
Native T3 Dev remains available and behaves as T3 designed it.

Auldrics owns the outward product identity, Clerk-backed people and organizations, the hosted team
data plane, sources, Day 0, Strategy, GTM, plans, artifacts, revisions, reviews, Library, private
prompts and workflows, collaboration, usage, entitlements, and billing. Marketing is the default
product experience. An explicit user-approved handoff may open work in native Dev.

The boundary follows four rules:

1. Verify people and organization membership through Clerk; use T3 authentication only for access
   to an execution environment.
2. Keep shared customer work in the hosted Auldrics database; use Git only for optional export or
   implementation work.
3. Invoke native T3 execution through small reviewed seams; do not fork providers, sessions,
   Connect, transport, or client foundations.
4. Pin every release to an exact T3 commit, review upstream changes, run native regressions, and
   keep the downstream compatibility layer small enough to replay.

## Reset baseline

- Upstream repository: `https://github.com/pingdotgg/t3code.git`
- Selected upstream commit: `560d4a4560ddb5f42c8f8e0e35fa7827c0e46f80`
- Clean candidate branch: `agent/auldrics-core-reset`
- Pre-reset branch namespace: `archive/2026-08-12/*`
- Full local ref bundle: `auldrics-all-refs.bundle`
- Bundle SHA-256: `a662963dbca1f83fdb8cb2afbf78fa3a53f348d8451942a65557239579075430`

The reset does not delete earlier work. Remote archive branches preserve the implemented and
reviewed lines, and the complete bundle preserves every ref. Useful domain behavior can be
reintroduced only after it is reduced to the new product/platform boundary.

## Archived issue index

Issues #1–#27 remain on GitHub with their full bodies and history. They were closed as superseded,
not erased. This index records the prior planning set:

- #1–#7: platform authority, baseline, identity, domain, workspace, authorization, and continuity
- #8–#12: persistence, evidence, presence, provenance, and Connect
- #13–#17: UI, donor inventory, end-to-end proof, delivery epic, and authority reconciliation
- #18–#20: Day 0, workflow/artifact catalog, and Dev handoff
- #21–#27: shell, Sources/Library, Day 0 UI, workflow UI, artifact UI, handoff UI, and public site

Closed issues are evidence, not the new backlog. New work must be a bounded child of #28 and state
which side of the T3/Auldrics boundary owns it.

## First proof

The first release slice should demonstrate this whole path without introducing a second platform:

1. A Clerk organization member opens the Marketing-first Auldrics shell.
2. They add a source and run one source-backed Day 0 generation through native T3 execution.
3. They choose Strategy or GTM and save a canonical revision to the hosted team database.
4. A teammate sees the committed revision and its server-authored actor/provenance.
5. The product records truthful provider and product usage.
6. Native Dev still works unchanged, including web, desktop, mobile, local, and remote paths.
7. A later T3 commit can be replayed through the documented intake process.
