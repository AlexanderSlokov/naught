# 10. Blueprint Table and React version strategy

**Status:** accepted
**Date:** 2026-12-19

## Context

`apps/web` currently runs Next.js `16.3.5`, React `19.3.0`, and
`@blueprintjs/core` `6.18.0`.

During Phase 1, `@blueprintjs/table` versions `6.2.4` and `6.2.6` mounted their
scroll containers and body height under React 19.3 and Turbopack, but rendered
zero cells and zero column headers. As a temporary measure,
`apps/web/components/SubjectTable.tsx` uses a plain HTML `<table>`. That plain
table handles `deps` axis scale (about 313 rows), but it does not provide row
virtualization or cell copy, which become necessary at `image` axis scale.

As of 2026-12-19, `@blueprintjs/table` `6.3.8` is published on npm with
`peerDependencies` declaring support for `react` `18 || 19`.

## Decision

**Follow a two-step path to adopt `@blueprintjs/table` before considering an
alternative table library:**

1. **Re-test `@blueprintjs/table` on React 19 first.** Install and test the
   latest `@blueprintjs/table` `6.x` release (`6.3.8` or newer) against the
   current React `19.3.0` and Next.js `16.3.5` toolchain. If cells and column
   headers render correctly, keep React 19 and migrate `SubjectTable.tsx` to
   `@blueprintjs/table`.
2. **Accept a controlled React downgrade if React 19 still fails.** If the
   latest `@blueprintjs/table` release still renders zero cells under React 19,
   downgrade React (and Next.js, if required by React peer dependencies) to a
   compatible React 18 release—provided that the downgrade does not break core
   frontend features or require large rewrites.
3. **Fall back only if a downgrade is not feasible.** If downgrading React
   breaks core frontend features, stay on React 19 and record a verified
   virtualization alternative for `SubjectTable.tsx`.

## Consequences

- `BACKLOG.md` replaces the passive upstream-wait condition on
  `@blueprintjs/table` with this two-step verification plan.
- Any React or Next.js version downgrade must pass `apps/web` build, typecheck,
  and unit tests, and must be verified visually in a browser against a live
  lake before merge.
- No third-party virtualization library is added until step 1 and step 2 have
  both been evaluated.
