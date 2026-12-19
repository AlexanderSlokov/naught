**Status:**  This file is the brief design document.

Read `../../README.md` first for what Naught is and why it exists. This document covers *how* it is built and the reasoning behind each choice, so that a future contributor (human or agent) does not re-litigate settled decisions or violate a constraint without knowing it was deliberate.

## 0. Glossary

### Axis

One kind of software supply chain decay that affects your software, and the attribute measured for it: `deps` and `image`. Every axis asks: *what was declared, what is observed, how far apart are they*. One data model serves all axes. Earlier operational axes (`placement`, `config`, `credentials`) are superseded per [ADR 0009](../references/adrs/0009-focus-axes-on-software-supply-chain.md).

### Collector

A replaceable adapter that reads one external system and writes rows: `deps.osv`, `image.registry`. An axis may have a **lightweight** collector and an **advanced** one (which is richer because a sibling tool is present). A collector holds no state between runs and must not be given a credential that can mutate your system's state.
### Subject

The thing an axis measures, identified by Package URL: `pkg:npm/left-pad@1.3.0`. A subject is a package *at a version*, because "is this compromised" and "has this been abandoned" are properties of a version.

### Claim

One statement, from one source, about one subject, at one moment. For example: "the lockfile `/repo/pnpm-lock.yaml` pins `pkg:npm/lodash@4.17.20`" (claim type `contains`, source `pnpm-lock`), or "OSV lists `GHSA-35jh-r3h4-6jhm` against `pkg:npm/lodash@4.17.20`" (claim type `advisory`, source `osv`). A collector emits claims. It does not emit verdicts.

### Evidence

A claim as the lake stores it: one row of `{stem}.evidence.parquet`, never edited after the run seals. Beside the claim, the row records the run that saw it, its source and the most original source behind that one, its two grades, when Naught saw it (`observedAt`), when the source made it (`sourceAssertedAt`), and when it goes stale (`staleAfter`). A package with five advisories is six evidence rows: one `contains` and five `advisory`. The columns are listed in [`../references/lake-schema.md`](../references/lake-schema.md). See [ADR 0007](../references/adr/0007-evidence-replaces-observations-and-blind-spots.md).

### Observation kind

The shape of the answer a claim records. There are three:

| Kind | Means | Example |
| --- | --- | --- |
| `observed` | The source made the claim | OSV lists `GHSA-35jh-r3h4-6jhm` |
| `absent_in_scope` | Naught asked a source that covers the subject, and the source returned nothing | OSV lists no advisory for `pkg:npm/ms@2.1.3` |
| `not_assessable` | Naught could not ask, or could not read the answer; the row carries a reason | the OSV batch holding `pkg:npm/ms@2.1.3` timed out |

`absent_in_scope` is a narrow sentence: "this source had nothing", not "there is nothing". A request that failed never produces it.

### Reliability and credibility

Two grades on every evidence row, taken from the NATO Admiralty code and never combined into one score. **Reliability** (A–F) grades the source *for that claim type*: OSV is `A` for `advisory`. **Credibility** (1–6) grades the claim itself: 2 for one source observing it, 3 for an absence, 6 for not assessable, and 1 only when two independent origins agree. F and 6 mean "cannot be judged", not "bad". See [ADR 0008](../references/adr/0008-two-axis-source-grading.md).

### Assessment

A judgement derived from evidence rows, computed when it is requested and never stored, because whether it is stale depends on the clock. For each subject in the latest run, the `known_advisories` assessment is one of `established`, `conflicting`, `stale`, `missing` or `not_assessable`, and it names the evidence ids it rests on. `GET /axes/:axis/assessments` returns them.

### Container

Where a subject was found: a repository at a commit, an image digest, a host. Containers hold subjects and are not subjects themselves. For the `deps` axis, the container is the lock file the collector was pointed at.

### Declared, observed, drift

- **Declared**: what a source of truth says (your Git repo): the version a lock file pinned, the digest a tag resolved to when an image was built.
- **Observed**: what reality Naught has checked: `OSV` reports about that version today, what the tag resolves to today.
- **Drift**: the distance between **Declared** and **Observed** as a number. Comparable within an axis and meaningless across axes: on `deps` it counts advisories, on `image` it reports a digest that moved and how old the running one is. A `null` drift is a subject the collector saw, but could not give an exact number (but it is not "zero", definitely not).

### Run

One execution of one collector against one scope. The run is the unit of everything: it writes its own Parquet files, states its own coverage, and is never edited afterwards. Runs are not merged into a current state. The state *is* the newest run, and the run before it is what makes a delta possible.

### Scope

What a run was pointed at: `targets` and an optional `since`. Recorded in the run manifest so that the interface's action `look again` can repeat a run without an operator naming a target, and therefore without a path arriving over HTTP.

### Run manifest

`{stem}.run.json`, written beside the run's evidence file. It holds the rows' external metadata: the collector's own `RunSummary`, the `Scope` the run was pointed at, the targets it actually read (`scopeCompleted`), the artifacts it produced, the collector and grading versions, and the schema version it was written at.

A manifest that names no version reads as version 1. A version 1 run rewritten by `make migrate-lake` gains a second manifest, `{stem}.v2.run.json`, which lists the files it was rewritten from in `migratedFrom` and stands for the run from then on.

A run with no manifest is a run whose coverage is permanently unknown.

### Coverage

To define coverage, stick with this simple explanation: how much information that Naught's collector can gather, versus how much it suppose to gather.

For instance: Naught found 400 dependencies in a `packages.lock` file. But Naught's collector can only get an advisory verdict for 375 of them, other 25 are unknown. So in that run, it has a `coverage` of `375/400=0.94`.

### Blind spot

Something Naught could not see in that run: an evidence row whose observation kind is `not_assessable`, with one of these reasons: `unparseable`, `rate-limited`, `unreachable-upstream`, `access-denied`, `unsupported-ecosystem`, `opaque-layer`, `vendored-binary`, `other`.

Blind spots share the evidence table with what was seen. A query cannot add them to the list of observed subjects by accident, because no module reads the evidence files directly: every reader starts from the view `evidence_seen` or the view `evidence_unseen`, and a test fails if any module other than `apps/api/src/lake/evidence-views.ts` (and `v1-rows.ts`, which reads version 1 files for the rewriter) calls `read_parquet`. Schema version 1 enforced the same separation with a second file, `.blind.parquet`; ADR 0007 records why it changed.

An empty blind-spot list means: In that run, Naught's collector can collect all advisories of required subjects that need to be checked.

### Zero, unknown, unavailable

Three states Naught is never allowed to conflate:

| State           | Means                                                                      | Stored as                                           | Rendered as                                       |
| --------------- | -------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------- |
| **Zero**        | It was read, and there is nothing wrong with it                            | `absent_in_scope` evidence from a covering source   | a number, beside its coverage                     |
| **Unknown**     | It could not be read, Naught says which part and why                       | `not_assessable` evidence, with a reason            | a blind spot, and coverage below 100%             |
| **Unavailable** | The axis cannot be computed at all, because an input it requires is absent | no evidence for the axis, and a stated missing input | the axis states what is missing and what it needs |

### Finding

A subject whose drift is worth an operator's attention. Findings are counted per run (`openFindings`) and travel with the delta, so that "nothing changed" can never be read as "nothing is wrong" (prevent miss-leading assumptions).

### Delta

What moved between the two most recent runs of an axis of subjects. The delta is the product. 

What did not move is deliberately absent. 

### Lake

`runs/`. Immutable, append-only evidence Parquet plus one manifest per run, Hive-partitioned `axis=…/date=…`. The only thing in the system that cannot be recomputed, and therefore the only thing that is backed up.

### Derived cache

`naught.duckdb`. Everything the lake implies, materialized and indexed for the interface. Disposable at any moment by design, and dropping it is a tested path.

### Compaction

Merging a day's run files into a month partition to keep the file count flat and query planning fast. It writes a new file, verifies it holds exactly the rows of its sources, and only then marks the sources for deletion. 

It never edits a file in place.

### Schema version

Which generation of the Parquet column set a run was written at, stated by the run in its manifest. Adding a column does not change it. A rename or a type change does, and crossing that boundary requires an upgrade stop. The current version is **2**, the evidence table. Version 1 was one observation file and one blind spot file per run.

### Upgrade stop

A release an operator must pass through in order, because the lake is retained forever and a release that changes the column set therefore ships the re-writer that migrates the lake, and refuses to be jumped over. Borrowed from GitLab's upgrade path. The release that introduces schema version 2 is the first stop: it ships `make migrate-lake`.

### Drifted state

Something that exists but was never declared: the VM configured by hand, the realm added through a UI. Named here because every Naught axis compares a declaration against reality, and this is the class of decay with no declaration to compare against. Currently deferred, and leaning out of scope.

---

## 1. What Naught does, mechanically

1. **Collect.** Scheduled jobs pull facts from many sources: git repositories (lock files), artifact registries, vulnerability feeds...
2. **Normalize.** Consolidates sources of information to point out important aspects.
3. **Compare.** Each axis ( a.k.a. the attribute) has a *declared* reference and an *observed* reality. The difference is drift.
4. **Remember.** Every collection run is retained, so "what changed since I last know?" is always answerable.
5. **Show.** A dense, readable interface for the operator.
6. **Knock once.** When a drift number crosses an operator-set threshold, only one notification. No more spamming.

Naught never take actions to mutate the systems it observes. See `README`, *What Naught will never do*.

---

## 2. Design constraints

These are load-bearing. Breaking one requires an ADR that explains why.

| Constraint                         | Meaning in practice                                                                                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Read-only**                      | Every credential Naught holds for an external system is read-only.                                                                                                                                                                                                        |
| **Complex inside, simple outside** | Naught may be internally elaborate many collectors, a large graph, heavy processing. But It must stay simple is the operator's surface: one thing (a bunble in Helmchart that can be thrown in Kind is counted too) to deploy, one place to look, one decision per event. |
| **Easy to throw away**             | Truth is a directory of immutable files. Backup and Restore is just file copy. No hand-tended state, no clustering, no quorum.                                                                                                                                            |
| **Rebuildable from source data**   | Anything derived is also can be dropped and recomputed from retained raw collection runs. One command or CI trigger will do.                                                                                                                                              |
| **No sibling is required**         | Naught works alone. If a sibling Naughtian tool (or GUAC) is present, a richer collector for that axis becomes available.                                                                                                                                                 |
| **Blind spots are declared**       | What a collector cannot see is recorded as `unknown`, never silently omitted. A map that lies by omission is worse than no map.                                                                                                                                           |
| **No verdict without coverage**    | Every number Naught renders carries the `coverage`. <br>"Nothing found" alone is not a sentence Naught is allowed to say.                                                                                                                                                 |
### On being a service

Naught is an always-on server, but never try to modify the systems it observes, and its own state is append-only files which can rebuild from. 

It is not scoped to mean "no daemon". Watching global decay across many sources requires scheduled collection and retained history. If Naught is a tool that only runs when you remember to run it, then it is a kind of tool that tells you "be positive, don't be depressed" (useless advises).

---

## 3. Stack

| Layer             | Choice                                         | Why                                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Backend           | **NestJS** (TypeScript)                        | Module per collector; dependency injection makes collectors swappable; built-in scheduler and queue integration; GraphQL is first-class (which matters if we ever federate with GUAC).                             |
| Frontend          | **Next.js** + **Blueprint** (`@blueprintjs/*`) | Blueprint is Palantir's React toolkit, Apache-2.0, built for data-dense analytical interfaces. It is the correct aesthetic and functional fit for this application.                                                |
| Storage of record | **Parquet files on disk**, Hive-partitioned    | Raw runs are immutable, append-only, columnar, and compress extremely well against repetitive data. No database , so no database to be corrupted.                                                                  |
| Query engine      | **DuckDB**                                     | Embedded. No server, no port, no operator surface.<br>Reads the Parquet lake directly (`SELECT * FROM 'runs/**/*.parquet'`), supports `WITH RECURSIVE` for transitive dependency closure.                          |
| Derived cache     | **One `naught.duckdb` file**                   | Materialized entities, edges, and drift, indexed for the UI. <br>Pure cache. `rm naught.duckdb && naught rebuild` is always safe and is a tested path.                                                             |
| Queue             | **Redis** + BullMQ                             | Collection is bursty and retryable. Collectors call rate-limited external APIs; retry with backoff, blocked-job visibility, and survival across restarts are worth one container.                                  |
| Run events        | **WebSocket** (`ws`), on the API's own port    | A run started from the interface outlives its request. The browser uses its native `WebSocket`, so the interface gains no dependency for it; the API shares the HTTP port, so deployment gains no second listener. |
| Validation        | **zod**                                        | TypeScript types vanish at runtime. Every external payload is validated at the boundary before it is trusted.                                                                                                      |
| Shared types      | A `../../packages/shared` workspace                  | One set of types across collectors, API, and UI. This is the main reason the whole stack is TypeScript.                                                                                                            |

### Why not Postgres

Naught's central question is *"what is true now versus at time T"*, which is a columnar scan over immutable history of DuckDB and Postgres's worst case. DuckDB also removes a server, a port, a connection pool, and a backup procedure from the human operator. **But if graph traversal becomes the bottleneck rather than history scanning, revisit this with an ADR.**

Postgres was the first candidate and remains the fallback if the graph outgrows recursive CTEs. 

### Why not Go/Rust

Naught is network-bound. It waits on external resources to be polled into `Parquet lake`,  and no need to ingest some Petabytes of JSON API. 

The advantage of a compiled runtime would be single-binary deployment, but a server run in OCI container already removes most of that benefit. 

Schema sharing and UI velocity matter more here.

### Why not Laravel 

A strong contender on capability indeed, but rejected on toolchain preference and because a split-language stack loses end-to-end shared types. 

`Composer` is quite flaky, `PHP interpreter` requires more effort just to make it run as fast as V8 engine.

### The npm paradox

Naught runs on the ecosystem it exists to watch. This is not an embarrassment — it is the acceptance test. Point Naught at Naught's own repository. If it cannot find the rot in itself, it does not work.

### Do not mix design systems 

`Blueprint` has its own visual language. Do not introduce `shadcn/ui`, `Material`, or `Chakra` alongside it.

---

## 4. Repository layout

```
naught/
├── apps/
│   ├── api/             # NestJS: collectors, lake, scheduler, compactor, API, notifier
│   └── web/             # Next.js + Blueprint
├── packages/
│   └── shared/          # zod schemas + inferred types, shared by both apps
├── fixtures/            # lockfiles known to be rotten, so the detector stays tested
├── docs/                # Diátaxis: adr/, references/, explanation/
├── ROADMAP.md           # capabilities, by phase and target version
├── BACKLOG.md           # tasks, with the files they touch and their done-when
├── CHANGELOG.md         # what landed, written for an operator
├── Makefile             # every command a person actually runs
├── docker-compose.yml
└── ARCHITECTURE.md
```

Three containers: `api`, `web`, `redis`. One volume, holding the lake and the cache:

```
/var/lib/naught/
├── runs/                        # truth. immutable, append-only
│   ├── axis=deps/date=2026-09-24/
│   │   ├── deps-osv--030412-811d6f.evidence.parquet # every claim: seen, absent, not assessable
│   │   └── deps-osv--030412-811d6f.run.json         # what it set out to see
│   ├── axis=deps/date=2026-09-20/                   # a version 1 run, after make migrate-lake
│   │   ├── deps-osv--101500-0a1b2c.obs.parquet      # kept; read by no reader
│   │   ├── deps-osv--101500-0a1b2c.blind.parquet    # kept; read by no reader
│   │   ├── deps-osv--101500-0a1b2c.run.json         # superseded by the .v2 manifest
│   │   ├── deps-osv--101500-0a1b2c.evidence.parquet # the rewrite
│   │   └── deps-osv--101500-0a1b2c.v2.run.json      # written only after the rewrite verified
│   ├── axis=image/date=2026-09-24/
│   │   └── image-registry--030507-4a91c2.evidence.parquet
│   └── axis=deps/month=2026-08/part-0000.parquet    # compacted
└── naught.duckdb                # cache. droppable
```

A run file is named `{collector}--{HHMMSS}-{nonce}.evidence.parquet`. The timestamp and the nonce  prevent two runs of the same collector inside **one clock tick**, which would otherwise write the same name and `COPY TO` overwrites silently, last-write-wins on disk. The writer refuses to overwrite an existing run file rather than trusting the name to be unique.

Beside them sits the run's manifest, `{stem}.run.json`, holding the collector's own `RunSummary` and the `Scope` the run was pointed at. 

Rows record what was seen; they cannot record what the collector expected to see, and so they cannot answer *at what coverage*. A lake of 313 clean rows looks identical whether the collector read 313 packages or read 313 of 400 and gave up. Reconstructing the denominator from the rows would put the count at the mercy of the same collector that failed to count, which is what `RunSummary.expected` is nullable to prevent. The run states its coverage once, and every reader reads it rather than deriving it.

The scope is recorded so that a run can be repeated without anyone naming a target again. The interface's one action is *look again*, and it can only mean that honestly if the lake or `naught.config.json` remembers what was looked at. A manifest written before `scope` or manifests existed carries `summary: null` and `scope: null` permanently: its coverage reads as `unknown` forever rather than being reconstructed from incomplete rows, and repeating that axis uses the declared targets in `naught.config.json`.

What a run saw and what it could not see are rows of one file, told apart by `observationKind`. Schema version 1 kept them in separate files, because they shared column names and a glob matching both would have added each *could not see it* row to the list of things seen. Version 2 moves that guard from the file system to the read path: `apps/api/src/lake/evidence-views.ts` is the only module that reads evidence files, every query starts from its `evidence_seen` or `evidence_unseen` view, and a test enforces this ([ADR 0007](../references/adr/0007-evidence-replaces-observations-and-blind-spots.md)).

There is no `migrations/` directory. Parquet files carry their own schema; the derived cache is rebuilt. The lake nonetheless has a schema *version*, stated by each run in its manifest. Columns may be added within a version and readers union by name; renaming a column or changing its type is a new version, and reaching it requires an upgrade stop. On startup the API refuses to serve a lake that holds version 1 runs without a `.v2.run.json`, or any run written at a version newer than it reads, and names the command or release that resolves it.

---

## 5. Collectors

A collector is a `NestJS` module implementing one interface. It fetches, validates with `zod`, and streams claims to a sink: what the source said, and — as `not_assessable` claims with a reason — what it could not find out. It does not compute drift; drift is derived from the claims (§6).

Claims stream to the sink rather than accumulating in a return value: a monorepo lock file can carry tens of thousands of entries, and the run must survive being larger than memory. 

`expected` is nullable. A collector that does not know how much it was supposed to see must say so rather than report 100%.

### Axes of Naught observation

| Axis                     | Status     | Declared                                   | Observed                                | Lightweight collector                                        | Advanced collector (optional)              |
| ------------------------ | ---------- | ------------------------------------------ | --------------------------------------- | ------------------------------------------------------------ | ------------------------------------------ |
| **Dependency rot**       | **v1**     | what you used to built + how well are them | what upstream now says about it         | Read lock files from git, query OSV batch API                | Query a running GUAC instance over GraphQL |
| **Base image tag drift** | **v1**     | base image digest at build time            | digest of that same tag resolves to now | Read Dockerfile/build metadata, resolve tag against registry | —                                          |
| Placement drift          | superseded | the scheduling blueprint                   | where workloads actually run            | Out of scope ([ADR 0009](../references/adrs/0009-focus-axes-on-software-supply-chain.md)) | —                                          |
| Configuration drift      | superseded | declared node state                        | node state now                          | Out of scope ([ADR 0009](../references/adrs/0009-focus-axes-on-software-supply-chain.md)) | —                                          |
| Credential staleness     | superseded | intended lifetime                          | time since last rotation                | Out of scope ([ADR 0009](../references/adrs/0009-focus-axes-on-software-supply-chain.md)) | —                                          |

The three operational axes (`placement`, `config`, `credentials`) are superseded by [ADR 0009](../references/adrs/0009-focus-axes-on-software-supply-chain.md). Dedicated operational tools handle those domains better; Naught focuses on software supply chain axes only.

### Base image tag drift, specifically

`FROM node:20-alpine`  is mutable;

```
declared:   sha256:a1b2…   # digest the tag resolved to when the image was built
observed:   sha256:f9e8…   # digest the same tag resolves to now
drift:      the tag moved under you

           + age of the digest actually running: 47 days
```

Whether the tag has moved, and how old the running digest is. Both need only registry read access.

The *declared* digest is read from whichever of three sources is present, in this order: the base-image annotations in the image's own config, a provenance record from the build, an SBOM naming the base image. When an image carries none of the three, the axis reports itself unavailable and names what is missing, rather than resolving the tag twice and calling the agreement *no drift*.

---

## 6. Data model

Three layers, in increasing derivation. Only the first is truth:

1. **Evidence**: immutable Parquet, partitioned `axis=…/date=…`, one row per claim. A claim that contradicts another is kept, not resolved at write time; a claim that could not be assessed is kept as `not_assessable`. This is the source of truth and the only thing that cannot be recomputed.
2. **Derived views**: drift, findings and the delta, computed from evidence by the views in `apps/api/src/lake/evidence-views.ts`. `subject_drift` reproduces the version 1 per-subject row, so `drift` on the `deps` axis is still the count of advisories OSV lists against a version. `rebuild-cache` materializes `evidence` and `subject_drift` into `naught.duckdb`; both can be dropped and rebuilt.
3. **Assessments**: per subject, as of a moment — `established`, `conflicting`, `stale`, `missing` or `not_assessable` — with the evidence ids each rests on and a `ruleVersion`. Computed when requested and never cached, because staleness depends on the clock.

Changing how drift or an assessment is computed changes a view or a rule version. It never rewrites evidence, so the change applies to every run already stored.

The interesting query is never "what is true now" alone. It is always "what is true now *versus* what was true at time T". The partition layout exists to make that question cheap: a query bounded by date touches only the files in those partitions.

### The unit of the graph

**A node is a package at a specific version, identified by Package URL (purl).**

```
node:   pkg:npm/left-pad@1.3.0
        pkg:oci/node@sha256:f9e8…?repository_url=docker.io/library
        pkg:deb/debian/openssl@3.0.11-1~deb12u2

contains edge:
        repo:github/acme/api@<commit-sha>
          └── pkg:npm/left-pad@1.3.0
```

Repositories, image digests, and builds are **containers** that hold nodes, not nodes themselves.

This is deliberately one level finer than GUAC, which treats the OS package as its smallest unit. Naught cannot work at that granularity: "is this compromised" and "has this been abandoned" are both properties of a *version*, not of a package name. A vulnerability feed says `left-pad@1.3.0`, not `left-pad`. Dropping the version would mean re-deriving it on every query from data we chose not to keep.

Being finer-grained than GUAC is also what keeps federation coherent: a GUAC node maps onto a Naught node by widening, which is lossless. The reverse would not be.

### Retention

Raw runs are kept **forever**. They are not deleted, rolled up, or summarized away.

This is affordable because of the format, not in spite of it: consecutive runs of the same scope are nearly identical, and Parquet's dictionary and run-length encoding compress that to very little. A monthly **compactor** merges the day's files into month partitions, which keeps the file count flat and query planning fast. Compaction is row-preserving and verified before any original is dropped; the invariant is stated in §10. Old month partitions may be moved to cold storage; they are never dropped.

The alternative — a retention window — puts an expiry date on the one question Naught exists to answer. *"What changed since I last trusted this?"* must not have a floor of "since March".

### Coverage

A run reads the lock file and finds 400 dependencies to ask about. It gets an answer back for 375 of them — *no advisory*, or *n advisories* — and no answer at all for the other 25, because OSV rate-limited one batch and two lock file keys were not `name@version`. Coverage is 375 of 400: **0.94**.

```
expected  400      # dependencies the run found to ask about
observed  375      # dependencies it got an answer for
coverage  0.94     # observed / expected
```

The 25 it could not answer for are written to the lake one by one, each carrying the reason it failed. Coverage states them as a proportion; the blind spot rows state them by name.

The collector reports `expected` as soon as it has parsed the lock file, before the first request goes out, and the run computes coverage once when it seals. The figure is recorded in the run manifest, and every reader takes it from there — nothing counts a denominator back out of the rows, because that count would come from the same collector that failed to reach them (§4).

A collector pointed at something whose parts it cannot count in advance reports `expected: null`. Coverage is then `null`, which the interface shows as `coverage unknown`, never as complete.

Coverage travels with every number computed from the run, all the way to the interface:

> Nothing found. Scanned 82% of what was declared. *18% unknown — 4 vendored binaries, 1 unresolvable registry.*

There is no coverage so low that Naught withholds what it found, and no answer that leaves without its coverage attached.

---

## 7. Notification

One rule: **an event costs the operator at most one decision, or none.**

- A finding fires when a drift value crosses a threshold the operator set, or when a new finding appears that was not in the previous run.
- A finding that was already reported and has not changed does not fire again.
- Every notification states: what changed, which entities are affected, how far it spreads, the coverage it was found at, and what decision is being asked for.
- Channels are pluggable. Start with one (webhook), add more later.

If Naught ever becomes a thing the operator must remember to check, it has failed.

---

## 8. Deployment

`docker-compose up`. Three services, one volume. Configuration by environment variables and one config file listing enabled collectors and their scopes.

Credentials: read-only tokens for every external system. The API holds them; nothing else does.

There is no schema migration step. On startup the API ensures `naught.duckdb` matches the current code's schema version; if it does not, it rebuilds the cache from the lake. A fresh deployment and a stale cache take the same code path.

The lake is checked on the same startup and handled differently. A stale cache is rebuilt without asking anyone; a lake written at a schema version this code cannot read stops the API, which names the upgrade stop that can read it (§10). The cache is disposable and the lake is not, so only one of the two may be dealt with silently.

Backup is copying `runs/`. `naught.duckdb` is never backed up — restoring it would be slower than rebuilding it.

---

## 9. Acceptance test

Point Naught at the Naught repository itself, plus one real registry and one real project.

It passes when it can answer, without manual work:

- What is this project made of, including transitive dependencies?
- Which of those has a known problem right now?
- Has the base image tag moved since we built against it?
- What changed since the previous run?
- What could it not see, and why — and what coverage does that leave?

Then delete `naught.duckdb`, run `naught rebuild`, and get identical answers.

And when a week of running produces no notifications on a quiet week, and exactly one notification on the day something actually broke.

---

## 10. Open questions

Of the six questions this section opened with, three are answered below, two are deferred on purpose, and one is still open.

Each answer is the decision of record. It is owed an ADR under `../references/adr`, and the reasoning is written here first so that none of it is lost while `docs/` is reorganized into Diátaxis. Reversing one of these means writing the ADR that says why — not editing the paragraph.

### Answered

#### Where `declared` comes from for base images

`declared` is the digest the tag resolved to when the image was built. Naught reads it from the first of three sources that is present:

1. **The image's own config** — the `org.opencontainers.image.base.digest` and `…base.name` annotations, which BuildKit writes at build time. The cheapest path by a wide margin: it needs the registry read access this axis already requires, and nothing else deployed.
2. **Build metadata** — a provenance record or CI artifact naming the digest that was resolved when the image was built. The most authoritative source, and available only where the builder was configured to record it.
3. **An SBOM** — when it lists the base image as a component and carries its digest.

When none of the three is present, the axis does not guess, does not resolve the tag twice and call the agreement "no drift", and does not render an empty panel. It renders **unavailable**, naming what it looked for and what would make it work:

> Base image drift unavailable for `acme/api:2026.9`. No build-time digest recorded. This axis needs one of: base-image annotations in the image config, a provenance record from the build, or an SBOM naming the base image.

*Unavailable* is a third state beside zero and unknown (§12) and is reported as itself. "The tag has not moved" and "nobody wrote down where the tag pointed" are exactly the two facts this project exists to keep apart.

#### Parquet schema evolution

Raw runs are kept forever (§6), so files written years apart must answer one `SELECT`, and the lake outlives the code that wrote it. The rule follows GitLab's upgrade path (`docs.gitlab.com/update/upgrade_paths/`): most upgrades are unremarkable, a few are **required stops**, and the operator is told which rather than being allowed to skip one.

- **Within a schema version, additions only.** A new column is appended, and files written before it read as `NULL` — readers union by name, which `../../apps/api/src/lake/schema.ts` declares rather than infers. No stop, no rewrite, any version to any version.
- **A rename or a type change is a new schema version**, and the release carrying it is an upgrade stop. That release ships a rewriter: it reads the lake at the old version, writes it at the new one, verifies the result by the compaction invariant below, and only then lets the API serve. An operator may not jump across a stop, in the same way GitLab requires the latest patch of the current minor and every stop in between before a major.
- **The version is recorded by the run**, in its manifest, beside the coverage figure and for the same reason: the writer states what it wrote and readers read it, rather than sniffing columns and inferring a generation. The column set in `schema.ts` as of this document is schema version **1**; a manifest that names no version is read as 1, and so is a run that has no manifest at all.
- **The API refuses rather than improvises.** On startup it compares the lake's schema versions against what the code can read. Older and rewritable: it names the upgrade stop to install. Newer than the code: it refuses to serve, because reading tomorrow's columns under today's assumptions is how a lake starts lying quietly.

This is deliberately the unglamorous option. The alternative — a reader clever enough to reconcile any two generations of the schema on the fly — puts the integrity of the one irreplaceable artifact into the hands of the most complicated code in the repository. Making an operator install `0.7` before `0.8` costs them one command. Mis-typing a column in a file nobody will read for two years costs them the history.

#### Compaction and immutability

Compaction rewrites files; `runs/` is immutable. The invariant that reconciles the two is Grafana Mimir's, whose block storage solved this problem for Prometheus data — and Naught, one retained run at a time, is coming to resemble Prometheus.

Mimir compacts in two directions. **Vertical** compaction merges blocks that cover the same time range from different replicas and deduplicates their samples; Naught has no analog and needs none, because no two runs are replicas of each other. **Horizontal** compaction merges adjacent time ranges into larger blocks to shrink the index; that is precisely Naught's day-into-month merge, and it is the only half that is borrowed.

The lifecycle is the part that carries the invariant:

1. The compactor **writes a new file**. No existing file is opened for writing. *Immutable* is a claim about files on disk, and compaction does not break it — it adds one.
2. The compacted file's manifest **records its sources**, so any row can be traced back to the run that observed it. Mimir keeps the same lineage in each block's `meta.json`.
3. The sources are **marked** for deletion, not deleted. A reader that has already planned a query against them finishes against them.
4. The hard delete follows **after a grace period** — Mimir's `-compactor.deletion-delay`, which exists so that readers discover the compacted block before its inputs disappear. Naught's grace period is its own value with the same purpose.

Two conditions gate step 3: the compacted file must hold exactly the rows of its sources, verified by per-source row count and by checksum; and the sources must still be readable when that check runs. A source that fails verification is left in place and marked so the compactor does not retry it forever. A lake that stops compacting is merely slow. A lake that drops a row it cannot prove it copied is wrong, and it is wrong about the only thing it cannot rebuild.

Stated once: **compaction changes how many files sit under an axis, and never the multiset of rows in them.** Anything that cannot say that of itself is not compaction, and does not get to delete an original.

#### The coverage denominator for base images

Coverage has one definition (`observed / expected`), and each collector names what `expected` counts before sending external requests. For `deps.osv`, `expected` is the total number of lockfile package keys (`entries.length + unparseable.length`). For `image.registry`, `expected` is `scope.targets.length` — one base-image tag drift check per target container image in scope. When 3 of 40 target images lack all three build-time digest sources, `observed` is 37, those 3 images are recorded as `not_assessable` (`missing-declared-digest`), and `coverage` is `0.925`. When zero readable target images in scope carry any of the three sources, the axis reports itself `unavailable` and names all three remedies.

### Deferred on purpose

- **Accreted state.** Leaning out of scope, and heading for a cold backlog rather than an answer. Undeclared *infrastructure* is found far more cheaply by the IaC that was supposed to create it: a plan that reports a resource it does not manage is the same finding, reached without Naught. Naught observes software — what a system is assembled from, and how far those parts have drifted from what was declared. Growing an inventory axis to catch the hand-made VM widens the tool past the question it exists to answer, and §11 already refuses the neighbouring job of standing infrastructure up. What would reopen this: an axis where the *software* accretes undeclared, such as a package present in a running image and in no lock file. That case has a declaration to compare against, which is what makes it Naught's.
- **Graph traversal at scale.** Recursive CTEs in DuckDB are the bet, and the POC has not yet proved the bet needs hedging. Naming a depth or a breadth now would be designing against an imagined load, and §3 already records what to do instead — revisit Postgres with an ADR when traversal, rather than history scanning, is the bottleneck. The signal is a measured one: a traversal the interface visibly waits on, against a real lake. Until then this sits where §5 puts the three unimplemented axes, on YAGNI, on purpose.

### Settled, do not reopen without an ADR

Unit of the graph (package version, purl) · retention (indefinite, compacted) · storage engine (Parquet + DuckDB) · blind spot handling (coverage on every verdict, no refusal threshold; stored as `not_assessable` evidence, read only through views) · evidence as the unit of the lake (one row per claim, two-axis grading, ADR 0007 and 0008) · supply-chain-only axes (`deps`, `image`; operational axes `placement`, `config`, `credentials` superseded by [ADR 0009](../references/adrs/0009-focus-axes-on-software-supply-chain.md)) · always-on service · `declared` for base images (three sources in order, then *unavailable*) · schema evolution (additive within a version, upgrade stops across one) · compaction (row-preserving, verified, mark before delete) · `@blueprintjs/table` verification and React downgrade fallback ([ADR 0010](../references/adrs/0010-blueprint-table-and-react-version-strategy.md)).

---

## 11. Non-goals

- Not a remediation tool. It never patches, upgrades, or restarts anything.
- Not a dashboard. A dashboard is a snapshot; Naught's product is the difference between snapshots.
- Not a provisioning or wiring layer. Standing up infrastructure and connecting services to each other is a separate problem and not Naught's.
- Not an Internal Developer Platform. Naught serves the person who operates the systems, not the person who ships applications onto them.
- Not a replacement for GUAC. GUAC goes deeper on one axis. Naught spans several, works one level finer, keeps history, and comes to you.
---

```text

                                 BROWSER
        │                           │                           ▲
        │ (1) GET /                 │ (2) POST /runs            │ (3) ws /runs/stream
        │     trang                 │     bấm "Collect"         │     tiến độ + kết quả
        ▼                           │                           │
┌───────────────────┐               │        CORS: NAUGHT_WEB_ORIGIN (một origin)
│  web   :3000      │               │                           │
│  Next 16 · RSC    │               │                           │
│                   │               └───────────┬───────────────┘
│  page.tsx  ───────┼──── lib/api.ts            │   NEXT_PUBLIC_NAUGHT_API_URL
│  (force-dynamic)  │     NAUGHT_API_URL        │   (nướng vào bundle lúc BUILD)
└─────────┬─────────┘     http://api:3001       │
          │              (chỉ server thấy)      │
          ▼                                     ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  api   :3001                    NestJS                                      │
│                                                                             │
│  ĐƯỜNG ĐỌC (GET, stateless)            ĐƯỜNG CHẠY (POST stateful)           │
│  ──────────────────────────            ──────────────────────────           │
│  FindingsController                    RunsController ── RunBroadcaster ────┼──► ws
│        │                                     │           (ws gateway,       │
│        ▼                                     ▼           snapshot 30s)      │
│  FindingsService                       CollectionStarter         ▲          │
│        │                                │    │    │               │         │
│        │                     latestScope│    │    │refuse         │         │
│        │                   (đọc .run.json)   │    │ nếu chạy      │         │
│        ▼                                ▼    ▼                    │         │
│  LakeService.query()              BullRunQueue ──► Redis ──┐      │         │
│  DuckDB :memory:                  jobId = collectorId      │      │         │
│        │                          (trùng id ⇒ bị từ chối)  │      │         │
│        │                                                   ▼      │         │
│        │                     CollectionProcessor (concurrency 1)  │         │
│        │                                     │                    │         │
│        │                    DepsOsvCollector.collect(scope, sink) │         │
│        │                                     │  └── OSV API (đọc) │         │
│        │                          ProgressReportingSink ──────────┘         │
│        │                            (đếm, throttle 250ms)                   │
│        │                                     │                              │
│        │                             ParquetRunSink                         │
│        │                          seal() ─┬─ .evidence.parquet              │
│        ▼                                  └─ .run.json  (summary + scope)   │
│    glob Parquet ◄─────────────────────────┘   discard()  nếu run hỏng       │
└──────────┬──────────────────────────────────────────────┬───────────────────┘
           │                                              │
           ▼                                              ▼
┌──────────────────────────────┐              ┌────────────────────────────┐
│  volume  /var/lib/naught     │              │           redis            │
│    --- True state ---        │              │  Giữ trạng thái điều phối  │
│                              │              │  của lượt chạy,            │    
│  runs/axis=deps/date=…/      │              │  không persist             │
│    *.evidence.parquet        │              │  mất = chạy lại là xong    │
│    *.run.json                │              └────────────────────────────┘
│    bất biến, append only     │
│  ── disposable cache ──      │      Run đang chạy không được ingest vào lake.
│       naught.duckdb          │      Lake chỉ nhận đúng 1 manifest khi seal,
└──────────────────────────────┘      và không nhận gì khi thất bại.

Hai storage có trạng thái định hình toàn bộ thiết kế:

┌─────────────┬───────────────────────────┬────────────────────────────────────────────┐
│             │      Parquet lake         │            Redis + broadcaster             │
├─────────────┼───────────────────────────┼────────────────────────────────────────────┤
│Write attempt│ seal() thành công         │ ngay khi enqueue                           │
├─────────────┼───────────────────────────┼────────────────────────────────────────────┤
│ Mất thì sao │ không khôi phục được      │ chạy lại là xong                           │
├─────────────┼───────────────────────────┼────────────────────────────────────────────┤
│ Ai đọc      │ mọi GET, qua glob Parquet │ GET /runs/current, socket                  │
└─────────────┴───────────────────────────┴────────────────────────────────────────────┘
```
