# Backlog

Tasks decomposed from [ROADMAP.md](./ROADMAP.md), grouped by the artifact they
modify. Each names the files it touches, what it depends on, and an explicit
condition for being done.

A task leaves this file when it is complete, and is described in
[CHANGELOG.md](./CHANGELOG.md) under `[Unreleased]`.

---

## Phase 2 · A second axis, and the loop that closes itself

**The image collector has no way to learn its declared digest**
*Files:* `apps/api/src/collectors/image-registry.collector.ts` (new),
`apps/api/src/collectors/collector.registry.ts`, ARCHITECTURE §5
*Depends on:* nothing outstanding
Decided in [ADR 0004](docs/references/adr/0004-where-declared-comes-from-for-base-images.md):
`declared` is read from base-image annotations in the image config, then a
provenance record, then an SBOM, and an image carrying none of the three makes
the axis unavailable rather than clean. None of that exists — the axis has no
collector at all.
The collector must also state what `expected` counts for an image, or record in
ARCHITECTURE §10 why it has none. A collector that always reports `null` makes
the coverage guarantee decorative, and §10 keeps that question open until the
first image collector answers it.
**Done when** a run against an image built with base-image annotations reports a
declared digest, an observed digest, and whether the tag moved; and a run against
an image carrying none of the three sources produces an unavailable axis naming
all three rather than a drift of zero.

**`GET /axes` cannot say "cannot be computed here"**
*Files:* `packages/shared/src/findings.ts`,
`apps/api/src/findings/findings.service.ts`,
`apps/web/components/AxisRail.tsx`
*Depends on:* The image collector has no way to learn its declared digest
`AxisAvailability.hasData` is a boolean, so "nothing has looked yet" and "this
axis cannot be computed against these inputs" arrive at the interface as the
same value. An operator fixes the first by pressing Collect and the second by
changing how their images are built; telling them apart is the whole point of
ADR 0004's unavailable state.
**Done when** the API distinguishes the two states in its response and the rail
renders each with its own sentence, including the one that names what is
missing.

**`@blueprintjs/table` does not render under React 19**
*Files:* `apps/web/components/SubjectTable.tsx`, `apps/web/package.json`
*Depends on:* nothing outstanding
Moved from Phase 1 because the plain HTML `<table>` handles `deps` scale (about 313 rows) correctly. Virtualization and cell copy become necessary at `image` axis scale. `Table2` mounted its scroll containers and body height, but rendered zero cells and zero column headers under React 19.3 and Turbopack on versions 6.2.4 and 6.2.6.
Per [ADR 0010](docs/references/adrs/0010-blueprint-table-and-react-version-strategy.md):
1. Re-test the latest `@blueprintjs/table` `6.x` release (`6.3.8` or newer, which declares React 19 peer support) on the current React 19 + Next.js 16 toolchain.
2. If it still fails to render cells, downgrade React (and Next.js if required) to React 18 if feasible without breaking core frontend features.
3. If a downgrade is not feasible, document a verified virtualization workaround.
**Done when** `@blueprintjs/table` renders cells and column headers in `SubjectTable.tsx` (either on React 19 with `6.3.8+` or after a verified React 18 downgrade that passes build, typecheck, and tests), or a verified virtualization alternative is documented.

**Remove superseded operational axes from shared types and web rail**
*Files:* `packages/shared/src/axis.ts`, `apps/web/components/AxisRail.tsx`, `apps/web/lib/selection.test.ts`, `docs/references/lake-schema.md`
*Depends on:* nothing outstanding
[ADR 0009](docs/references/adrs/0009-focus-axes-on-software-supply-chain.md) supersedes `placement`, `config`, and `credentials` so Naught focuses on software supply chain axes only. Those three values still exist in `Axis` and appear in the left rail as empty axes.
**Done when** `placement`, `config`, and `credentials` are removed from the active `Axis` enum, `AxisRail` displays only supply chain axes (`deps`, `image`), and all shared, API, and web tests pass.

**A deployed Naught has no way to record its first scope**
*Files:* `apps/api/src/collectors/`, `docker-compose.yml`, ARCHITECTURE §8
*Depends on:* nothing outstanding
Found while verifying interactive collection against `docker compose up`. The run button repeats the
scope of the last run that recorded one, and on a fresh deployment no run has.
`make poc-here` does not help: it runs on the host against `./data`, while the
containers read a volume. The only way to seed a scope today is to exec into the
API container and run the CLI by hand, which is not a thing an operator should
have to know.

ARCHITECTURE §8 already promises the fix — "one config file listing enabled
collectors and their scopes" — and it does not exist. Until it does, a deployed
Naught cannot collect anything without a shell.
**Done when** a fresh `docker compose up` can run a collection from the
interface without anyone entering a container.

**Manifests for runs written before manifests existed**
*Files:* `apps/api/src/lake/run-manifest.ts`
*Depends on:* nothing outstanding
A run sealed by an earlier build has Parquet files and no `.run.json`. The API
reports its coverage as unknown, which is correct and is also permanent — there
is no way to recover a denominator that was never recorded. Either accept that
those runs read as unknown forever, or write a one-off tool that backfills a
manifest with `expected: null` so the gap is explicit rather than incidental.
Since `CollectionRun.scope` was added, this issue has a second face. Manifests written before `CollectionRun.scope`
existed carry `null`, so the run they describe cannot be repeated from the
interface; `POST /runs` refuses and names `make poc-here`. That refusal is
correct and is also permanent for those runs, which is the same shape of problem
one level along. Whatever is decided here should cover both.
`make migrate-lake` already takes one position for the first face: a run with
no manifest is rewritten with a manifest holding `summary: null` and
`scope: null`, so its coverage reads as unknown and it cannot be repeated.
**Done when** the intended behaviour for pre-manifest runs is decided and
written down, whichever way it goes.
