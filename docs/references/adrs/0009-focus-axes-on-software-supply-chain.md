# 9. Focus axes on the software supply chain

**Status:** accepted
**Date:** 2026-12-19

## Context

Early design documents (`README.md`, `ROADMAP.md`, and `ARCHITECTURE.md` §5)
defined five axes of decay:

- `deps` (package dependencies)
- `image` (base container images)
- `placement` (workload scheduling placement)
- `config` (host and node configuration)
- `credentials` (credential age and rotation)

`ROADMAP.md` placed `placement`, `config`, and `credentials` in Phase 3
(`v0.3.0`).

In practice, dedicated operational tools already manage workload placement,
node configuration drift, and credential lifecycles well. Building and
maintaining collectors for those three operational domains inside Naught
duplicates capabilities that mature tools already provide and pulls development
away from Naught's core value: observing software supply chain decay with
source-attributed evidence and explicit coverage.

## Decision

**Supersede `placement`, `config`, and `credentials` as planned Phase 3 axes.
Naught focuses on software supply chain axes only.**

- Naught will not build collectors for workload placement, host configuration
  drift, or credential rotation.
- Phase 1 (`deps`) and Phase 2 (`image`) remain the active foundation.
- Future axes in Phase 3 and beyond must belong to the software supply chain
  (for example, SBOM completeness, build provenance, or artifact integrity).

## Consequences

- `ROADMAP.md` marks `placement`, `config`, and `credentials` in Phase 3 as
  superseded and narrows Phase 3 to software supply chain capabilities.
- `ARCHITECTURE.md` §0, §5, and §10 record that these three axes are out of
  scope.
- `README.md` marks these three axes as out of scope so operators do not expect
  them in future releases.
- Removing `placement`, `config`, and `credentials` from
  `packages/shared/src/axis.ts` and the web interface is tracked as a task in
  `BACKLOG.md`.
- Any future proposal to add an operational infrastructure axis requires a new
  ADR that supersedes this one.
