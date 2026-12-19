import { afterEach, describe, expect, it, vi } from "vitest";
import { parseOciImageRef } from "./oci-ref.js";
import {
  HttpOciRegistryClient,
  type RegistryHttpResponse,
  type RegistryHttpTransport,
} from "./oci-registry-client.js";

const DIGEST_ONE = `sha256:${"1".repeat(64)}`;
const CONFIG_DIGEST = `sha256:${"c".repeat(64)}`;

class FakeRegistryHttpTransport implements RegistryHttpTransport {
  readonly calls: Array<{ url: string; auth: string | undefined }> = [];
  private readonly routes = new Map<string, RegistryHttpResponse[]>();

  enqueue(url: string, response: RegistryHttpResponse): void {
    const existing = this.routes.get(url) ?? [];
    existing.push(response);
    this.routes.set(url, existing);
  }

  async get(
    url: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<RegistryHttpResponse> {
    this.calls.push({ url, auth: headers["authorization"] });
    const queue = this.routes.get(url);
    const next = queue?.shift();
    if (!next) {
      return { status: 404, headers: {}, bodyText: "not found" };
    }
    return next;
  }
}

const AMD64_DIGEST = `sha256:${"a".repeat(64)}`;
const ARM64_DIGEST = `sha256:${"b".repeat(64)}`;
const ATTESTATION_DIGEST = `sha256:${"d".repeat(64)}`;
const PROVENANCE_DIGEST = `sha256:${"e".repeat(64)}`;
const GHCR_API = "https://ghcr.io/v2/acme/api";

function ok(body: unknown): RegistryHttpResponse {
  return { status: 200, headers: {}, bodyText: JSON.stringify(body) };
}

function platformEntry(
  digest: string,
  architecture: string,
  annotations: Record<string, string> = {},
): object {
  return { digest, platform: { os: "linux", architecture }, annotations };
}

describe("HttpOciRegistryClient", () => {
  afterEach(() => void vi.unstubAllEnvs());

  it("reads the base annotations Docker Hub puts on each platform of an index", async () => {
    const http = new FakeRegistryHttpTransport();
    const amd64 = {
      "org.opencontainers.image.base.name": "debian:bookworm-slim",
      "org.opencontainers.image.base.digest": DIGEST_ONE,
    };
    http.enqueue(
      `${GHCR_API}/manifests/1`,
      ok({
        manifests: [
          platformEntry(ARM64_DIGEST, "arm64"),
          platformEntry(AMD64_DIGEST, "amd64", amd64),
        ],
      }),
    );
    const inspected = await new HttpOciRegistryClient(http).inspectTargetImage(
      parseOciImageRef("ghcr.io/acme/api:1"),
    );
    expect(inspected.annotations).toEqual(amd64);
    expect(http.calls).toHaveLength(1);
  });

  it("reads the BuildKit provenance attestation when no annotation names the base", async () => {
    const http = new FakeRegistryHttpTransport();
    const attestation = {
      digest: ATTESTATION_DIGEST,
      annotations: {
        "vnd.docker.reference.type": "attestation-manifest",
        "vnd.docker.reference.digest": AMD64_DIGEST,
      },
    };
    const layer = {
      digest: PROVENANCE_DIGEST,
      annotations: {
        "in-toto.io/predicate-type": "https://slsa.dev/provenance/v0.2",
      },
    };
    const statement = { predicate: { materials: [] } };
    http.enqueue(
      `${GHCR_API}/manifests/1`,
      ok({ manifests: [platformEntry(AMD64_DIGEST, "amd64"), attestation] }),
    );
    http.enqueue(`${GHCR_API}/manifests/${AMD64_DIGEST}`, ok({}));
    http.enqueue(
      `${GHCR_API}/manifests/${ATTESTATION_DIGEST}`,
      ok({ layers: [layer] }),
    );
    http.enqueue(`${GHCR_API}/blobs/${PROVENANCE_DIGEST}`, ok(statement));

    const inspected = await new HttpOciRegistryClient(http).inspectTargetImage(
      parseOciImageRef("ghcr.io/acme/api:1"),
    );
    expect(inspected.provenance).toEqual(statement);
  });

  it("sends the configured token to its own registry and to no other", async () => {
    vi.stubEnv("NAUGHT_REGISTRY_TOKEN", "operator-token");
    vi.stubEnv("NAUGHT_REGISTRY_HOST", "ghcr.io");
    const http = new FakeRegistryHttpTransport();
    http.enqueue(`${GHCR_API}/manifests/1`, ok({}));
    http.enqueue("https://evil.example/v2/base/manifests/1", ok({}));

    const client = new HttpOciRegistryClient(http);
    await client.resolveTag(parseOciImageRef("ghcr.io/acme/api:1"));
    await client.resolveTag(parseOciImageRef("evil.example/base:1"));
    expect(http.calls.map((c) => c.auth)).toEqual([
      "Bearer operator-token",
      undefined,
    ]);
  });

  it("refuses a token that names no registry host", () => {
    vi.stubEnv("NAUGHT_REGISTRY_TOKEN", "operator-token");
    vi.stubEnv("NAUGHT_REGISTRY_HOST", "");
    expect(() => new HttpOciRegistryClient()).toThrow(/NAUGHT_REGISTRY_HOST/);
  });

  it("exchanges a WWW-Authenticate Bearer challenge and reads Docker-Content-Digest", async () => {
    const http = new FakeRegistryHttpTransport();
    const manifestUrl =
      "https://registry-1.docker.io/v2/library/node/manifests/22-bookworm-slim";
    const tokenUrl =
      "https://auth.docker.io/token?service=registry.docker.io&scope=repository%3Alibrary%2Fnode%3Apull";

    http.enqueue(manifestUrl, {
      status: 401,
      headers: {
        "www-authenticate":
          'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/node:pull"',
      },
      bodyText: "",
    });
    http.enqueue(tokenUrl, {
      status: 200,
      headers: {},
      bodyText: JSON.stringify({ token: "issued-jwt-token" }),
    });
    http.enqueue(manifestUrl, {
      status: 200,
      headers: { "docker-content-digest": DIGEST_ONE },
      bodyText: JSON.stringify({ schemaVersion: 2 }),
    });

    const client = new HttpOciRegistryClient(http);
    const tag = await client.resolveTag(
      parseOciImageRef("node:22-bookworm-slim"),
    );

    expect(tag).toEqual({ digest: DIGEST_ONE, platformDigests: [] });
    expect(http.calls[2]?.auth).toBe("Bearer issued-jwt-token");
  });

  it("merges manifest annotations with OCI config blob Labels on inspectTargetImage", async () => {
    const http = new FakeRegistryHttpTransport();
    const manifestUrl = "https://ghcr.io/v2/naught/api/manifests/0.2.0";
    const blobUrl = `https://ghcr.io/v2/naught/api/blobs/${CONFIG_DIGEST}`;

    http.enqueue(manifestUrl, {
      status: 200,
      headers: {},
      bodyText: JSON.stringify({
        config: { digest: CONFIG_DIGEST },
        annotations: {
          "org.opencontainers.image.base.name": "node:22-bookworm-slim",
        },
      }),
    });
    http.enqueue(blobUrl, {
      status: 200,
      headers: {},
      bodyText: JSON.stringify({
        config: {
          Labels: {
            "org.opencontainers.image.base.digest": DIGEST_ONE,
          },
        },
      }),
    });

    const client = new HttpOciRegistryClient(http);
    const inspected = await client.inspectTargetImage(
      parseOciImageRef("ghcr.io/naught/api:0.2.0"),
    );

    expect(inspected.annotations).toEqual({
      "org.opencontainers.image.base.name": "node:22-bookworm-slim",
      "org.opencontainers.image.base.digest": DIGEST_ONE,
    });
  });
});
