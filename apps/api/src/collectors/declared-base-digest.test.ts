import { describe, expect, it } from "vitest";
import { resolveDeclaredBaseImage } from "./declared-base-digest.js";
import { parseOciImageRef, toBaseImagePurl } from "./oci-ref.js";

const DIGEST_A = `sha256:${"a".repeat(64)}`;
const HEX_B = "b".repeat(64);
const HEX_C = "c".repeat(64);

describe("parseOciImageRef and toBaseImagePurl", () => {
  it("normalizes Docker Hub shorthand references into canonical OCI purls", () => {
    const parsed = parseOciImageRef("node:22-bookworm-slim");
    expect(parsed).toEqual({
      registry: "registry-1.docker.io",
      repository: "library/node",
      tag: "22-bookworm-slim",
      digest: null,
    });
    expect(toBaseImagePurl(parsed)).toBe(
      "pkg:oci/node?repository_url=docker.io/library/node&tag=22-bookworm-slim",
    );
  });

  it("preserves explicit registries and namespaces", () => {
    const parsed = parseOciImageRef("ghcr.io/naught/api:0.2.0");
    expect(parsed.registry).toBe("ghcr.io");
    expect(parsed.repository).toBe("naught/api");
    expect(toBaseImagePurl(parsed)).toBe(
      "pkg:oci/api?repository_url=ghcr.io/naught/api&tag=0.2.0",
    );
  });

  it("rejects malformed image references with a descriptive error", () => {
    expect(() => parseOciImageRef("   ")).toThrow(
      /Invalid OCI image reference/,
    );
  });
});

describe("resolveDeclaredBaseImage (ADR 0004 priority order)", () => {
  it("prefers OCI base-image annotations over provenance and SBOM", () => {
    const resolved = resolveDeclaredBaseImage({
      annotations: {
        "org.opencontainers.image.base.name": "node:22-bookworm-slim",
        "org.opencontainers.image.base.digest": DIGEST_A,
      },
      provenance: {
        materials: [{ uri: "oci://alpine:3.20", digest: { sha256: HEX_B } }],
      },
      sbom: null,
    });

    expect(resolved).toEqual({
      baseImageRef: "node:22-bookworm-slim",
      declaredDigest: DIGEST_A,
      sourceId: "oci-image-config",
    });
  });

  it("falls back to SLSA build provenance when annotations are absent", () => {
    const resolved = resolveDeclaredBaseImage({
      annotations: {},
      provenance: {
        predicate: {
          buildDefinition: {
            resolvedDependencies: [
              {
                uri: "pkg:oci/node?repository_url=docker.io/library/node&tag=22-slim",
                digest: { sha256: HEX_B },
              },
            ],
          },
        },
      },
      sbom: null,
    });

    expect(resolved).toEqual({
      baseImageRef: "docker.io/library/node:22-slim",
      declaredDigest: `sha256:${HEX_B}`,
      sourceId: "build-provenance",
    });
  });

  it("reads the pkg:docker materials BuildKit writes and skips build tools", () => {
    const resolved = resolveDeclaredBaseImage({
      annotations: {},
      provenance: {
        predicate: {
          materials: [
            {
              uri: "pkg:docker/docker/dockerfile@1",
              digest: { sha256: HEX_C },
            },
            {
              uri: "pkg:docker/node@22-bookworm-slim?platform=linux%2Famd64",
              digest: { sha256: HEX_B },
            },
          ],
        },
      },
      sbom: null,
    });
    expect(resolved).toEqual({
      baseImageRef: "node:22-bookworm-slim",
      declaredDigest: `sha256:${HEX_B}`,
      sourceId: "build-provenance",
    });
  });

  it("does not guess when provenance lists the images of several stages", () => {
    const materials = [
      { uri: "pkg:docker/python@3.12-slim", digest: { sha256: HEX_B } },
      {
        uri: "pkg:docker/ghcr.io/astral-sh/uv@latest",
        digest: { sha256: HEX_C },
      },
    ];
    expect(
      resolveDeclaredBaseImage({
        annotations: {},
        provenance: { predicate: { materials } },
        sbom: null,
      }),
    ).toBeNull();
  });

  it("falls back to CycloneDX or SPDX SBOM when annotations and provenance are absent", () => {
    const cycloneResolved = resolveDeclaredBaseImage({
      annotations: {},
      provenance: null,
      sbom: {
        components: [
          {
            type: "container",
            name: "alpine",
            version: "3.20",
            hashes: [{ alg: "SHA-256", content: HEX_C }],
          },
        ],
      },
    });
    expect(cycloneResolved).toEqual({
      baseImageRef: "alpine:3.20",
      declaredDigest: `sha256:${HEX_C}`,
      sourceId: "sbom",
    });

    const spdxResolved = resolveDeclaredBaseImage({
      annotations: {},
      provenance: null,
      sbom: {
        packages: [
          {
            name: "debian",
            versionInfo: "bookworm-slim",
            primaryPackagePurpose: "CONTAINER",
            checksums: [{ algorithm: "SHA256", checksumValue: HEX_C }],
          },
        ],
      },
    });
    expect(spdxResolved?.sourceId).toBe("sbom");
    expect(spdxResolved?.baseImageRef).toBe("debian:bookworm-slim");
  });

  it("returns null when none of the three sources is present", () => {
    expect(
      resolveDeclaredBaseImage({
        annotations: {},
        provenance: null,
        sbom: null,
      }),
    ).toBeNull();
  });
});
