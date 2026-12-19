import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Claim } from "@naught/shared";
import type { RunSink } from "./collector.js";
import type { InspectedImageArtifacts } from "./declared-base-digest.js";
import { ImageRegistryCollector } from "./image-registry.collector.js";
import type { OciImageRef } from "./oci-ref.js";
import {
  RegistryHttpError,
  type OciRegistryClient,
} from "./oci-registry-client.js";

const DECLARED_DIGEST = `sha256:${"1".repeat(64)}`;
const MOVED_DIGEST = `sha256:${"2".repeat(64)}`;

class CapturingRunSink implements RunSink {
  expectedTotal: number | null = null;
  readonly claims: Claim[] = [];

  async expected(n: number): Promise<void> {
    this.expectedTotal = n;
  }

  async claim(c: Claim): Promise<void> {
    this.claims.push(c);
  }
}

class FakeOciRegistryClient implements OciRegistryClient {
  private readonly targets = new Map<string, InspectedImageArtifacts>();
  private readonly tagDigests = new Map<string, string>();
  private readonly failures = new Map<string, Error>();

  givenTarget(key: string, artifacts: InspectedImageArtifacts): void {
    this.targets.set(key, artifacts);
  }

  givenTagDigest(key: string, digest: string): void {
    this.tagDigests.set(key, digest);
  }

  givenFailure(key: string, error: Error): void {
    this.failures.set(key, error);
  }

  async inspectTargetImage(ref: OciImageRef): Promise<InspectedImageArtifacts> {
    const key = `${ref.repository}:${ref.tag}`;
    const err = this.failures.get(key);
    if (err) throw err;
    const found = this.targets.get(key);
    if (!found) throw new RegistryHttpError(404, key);
    return found;
  }

  async resolveTagDigest(ref: OciImageRef): Promise<string> {
    const key = `${ref.repository}:${ref.tag}`;
    const err = this.failures.get(key);
    if (err) throw err;
    const digest = this.tagDigests.get(key);
    if (!digest) throw new RegistryHttpError(404, key);
    return digest;
  }
}

describe("ImageRegistryCollector", () => {
  it("emits base_image and tag_digest claims when declared digest is found", async () => {
    const registry = new FakeOciRegistryClient();
    registry.givenTarget("naught/api:0.2.0", {
      annotations: {
        "org.opencontainers.image.base.name": "node:22-bookworm-slim",
        "org.opencontainers.image.base.digest": DECLARED_DIGEST,
      },
      provenance: null,
      sbom: null,
    });
    registry.givenTagDigest("library/node:22-bookworm-slim", MOVED_DIGEST);

    const sink = new CapturingRunSink();
    const collector = new ImageRegistryCollector(registry);
    const report = await collector.collect(
      { targets: ["ghcr.io/naught/api:0.2.0"], since: null },
      sink,
    );

    expect(sink.expectedTotal).toBe(1);
    expect(report).toMatchObject({
      observed: 1,
      expected: 1,
      coverage: 1,
      scopeCompleted: ["ghcr.io/naught/api:0.2.0"],
      unavailableReason: null,
      missingSources: [],
    });
    expect(sink.claims).toHaveLength(2);
    expect(sink.claims[0]).toMatchObject({
      claimType: "base_image",
      observationKind: "observed",
      sourceId: "oci-image-config",
      claimValue: {
        baseImage: "node:22-bookworm-slim",
        declared: DECLARED_DIGEST,
      },
    });
    expect(sink.claims[1]).toMatchObject({
      claimType: "tag_digest",
      observationKind: "observed",
      sourceId: "oci-registry",
      claimValue: { observed: MOVED_DIGEST },
    });
  });

  it("marks the axis unavailable naming all three sources when no target carries a declared digest", async () => {
    const fixture = join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "..",
      "fixtures",
      "images",
      "no-declared-digest.image.json",
    );
    const sink = new CapturingRunSink();
    const collector = new ImageRegistryCollector(new FakeOciRegistryClient());
    const report = await collector.collect(
      { targets: [fixture], since: null },
      sink,
    );

    expect(report.observed).toBe(0);
    expect(report.expected).toBe(1);
    expect(report.coverage).toBe(0);
    expect(report.unavailableReason).toMatch(/No build-time base image digest/);
    expect(report.missingSources).toEqual([
      "base-image annotations in the image config",
      "a provenance record from the build",
      "an SBOM naming the base image",
    ]);
    expect(sink.claims[0]).toMatchObject({
      observationKind: "not_assessable",
      notAssessableReason: "missing-declared-digest",
    });
  });

  it("keeps the axis available with lowered coverage when one of two images lacks a declared digest", async () => {
    const fixturesDir = join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "..",
      "fixtures",
      "images",
    );
    const sink = new CapturingRunSink();
    const collector = new ImageRegistryCollector(new FakeOciRegistryClient());
    const report = await collector.collect(
      {
        targets: [
          join(fixturesDir, "annotated-moved.image.json"),
          join(fixturesDir, "no-declared-digest.image.json"),
        ],
        since: null,
      },
      sink,
    );

    expect(report.observed).toBe(1);
    expect(report.expected).toBe(2);
    expect(report.coverage).toBe(0.5);
    expect(report.unavailableReason).toBeNull();
  });
});
