import { describe, expect, it } from "vitest";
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

describe("HttpOciRegistryClient", () => {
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
    const digest = await client.resolveTagDigest(
      parseOciImageRef("node:22-bookworm-slim"),
    );

    expect(digest).toBe(DIGEST_ONE);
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
