# Backlog

Tasks decomposed from [ROADMAP.md](./ROADMAP.md), grouped by the artifact they
modify. Each names the files it touches, what it depends on, and an explicit
condition for being done.

A task leaves this file when it is complete, and is described in
[CHANGELOG.md](./CHANGELOG.md).

---

## Phase 2 · Image collector

**Read the base image from an SBOM that a registry holds**
*Files:* `apps/api/src/collectors/oci-registry-client.ts`,
`apps/api/src/collectors/oci-manifest.ts`,
`apps/api/src/collectors/declared-base-digest.ts`
*Depends on:* nothing outstanding
[ADR 0004](docs/references/adrs/0004-where-declared-comes-from-for-base-images.md)
names an SBOM as the third source of the build-time digest. Naught reads an SBOM
only from a local `.image.json` file. An SPDX document can list the scanned image
itself as a `CONTAINER` package. The parser must not use that package as the base
image.
**Done when** a run against a registry image that has no base-image annotations
and no provenance record, but has an SBOM attestation that names its base image,
reports a declared digest from the source `sbom`.

---

## Phase 3 · Deeper software supply chain axes

No open tasks yet. Decompose Phase 3 supply chain capabilities here
once their design is approved.
