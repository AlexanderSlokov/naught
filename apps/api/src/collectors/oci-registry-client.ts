import { createHash } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";
import type { InspectedImageArtifacts } from "./declared-base-digest.js";
import type { OciImageRef } from "./oci-ref.js";

export interface RegistryHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly bodyText: string;
}

/**
 * Thin HTTP boundary owned by Naught so OCI registry calls are unit-tested
 * with a named fake class rather than live sockets.
 */
export interface RegistryHttpTransport {
  get(
    url: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<RegistryHttpResponse>;
}

export const REGISTRY_HTTP_TRANSPORT = Symbol("naught.registry-http-transport");
export const OCI_REGISTRY_CLIENT = Symbol("naught.oci-registry-client");

export class RegistryHttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(
      `OCI registry responded with status ${status} for ${url}; expected 200 OK`,
    );
  }
}

export interface OciRegistryClient {
  inspectTargetImage(ref: OciImageRef): Promise<InspectedImageArtifacts>;
  resolveTagDigest(ref: OciImageRef): Promise<string>;
}

const MANIFEST_ACCEPT = [
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
].join(", ");

const OciManifestBody = z.object({
  annotations: z.record(z.string(), z.string()).optional(),
  config: z.object({ digest: z.string().min(1) }).optional(),
  manifests: z
    .array(
      z.object({
        digest: z.string().min(1),
        annotations: z.record(z.string(), z.string()).optional(),
      }),
    )
    .optional(),
});

const OciConfigBlob = z.object({
  config: z
    .object({
      Labels: z.record(z.string(), z.string()).nullable().optional(),
    })
    .optional(),
});

@Injectable()
export class FetchRegistryHttpTransport implements RegistryHttpTransport {
  async get(
    url: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<RegistryHttpResponse> {
    const res = await fetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    const headerMap: Record<string, string> = {};
    res.headers.forEach((val, key) => {
      headerMap[key.toLowerCase()] = val;
    });
    return {
      status: res.status,
      headers: headerMap,
      bodyText: await res.text(),
    };
  }
}

/**
 * Read-only OCI Distribution Spec v2 client with Bearer token challenge
 * support for Docker Hub, GHCR, and standard OCI registries.
 */
@Injectable()
export class HttpOciRegistryClient implements OciRegistryClient {
  private readonly staticToken: string | null;

  constructor(
    @Optional()
    @Inject(REGISTRY_HTTP_TRANSPORT)
    private readonly http: RegistryHttpTransport = new FetchRegistryHttpTransport(),
  ) {
    this.staticToken = process.env["NAUGHT_REGISTRY_TOKEN"]?.trim() || null;
  }

  /**
   * Fetches an image's manifest and config annotations from its OCI registry.
   *
   * @example
   * await client.inspectTargetImage(parseOciImageRef('ghcr.io/acme/api:1.0.0'));
   */
  async inspectTargetImage(ref: OciImageRef): Promise<InspectedImageArtifacts> {
    const reference = ref.digest ?? ref.tag;
    const manifestUrl = `https://${ref.registry}/v2/${ref.repository}/manifests/${reference}`;
    const res = await this.authedGet(manifestUrl, { accept: MANIFEST_ACCEPT });
    const manifest = OciManifestBody.parse(JSON.parse(res.bodyText));
    const configLabels = await this.fetchConfigLabels(ref, manifest);
    return {
      annotations: { ...configLabels, ...(manifest.annotations ?? {}) },
      provenance: null,
      sbom: null,
    };
  }

  /**
   * Resolves the current `sha256` digest that an OCI tag points to right now.
   *
   * @example
   * await client.resolveTagDigest(parseOciImageRef('node:22-bookworm-slim'));
   */
  async resolveTagDigest(ref: OciImageRef): Promise<string> {
    const url = `https://${ref.registry}/v2/${ref.repository}/manifests/${ref.tag}`;
    const res = await this.authedGet(url, { accept: MANIFEST_ACCEPT });
    const headerDigest = res.headers["docker-content-digest"]?.trim();
    if (headerDigest && /^sha256:[0-9a-f]{64}$/.test(headerDigest)) {
      return headerDigest;
    }
    const computed = createHash("sha256").update(res.bodyText).digest("hex");
    return `sha256:${computed}`;
  }

  private async fetchConfigLabels(
    ref: OciImageRef,
    manifest: z.infer<typeof OciManifestBody>,
  ): Promise<Record<string, string>> {
    const configDigest = manifest.config?.digest;
    if (!configDigest) return {};
    const blobUrl = `https://${ref.registry}/v2/${ref.repository}/blobs/${configDigest}`;
    const blobRes = await this.authedGet(blobUrl, {
      accept: "application/vnd.oci.image.config.v1+json, application/json",
    });
    const parsed = OciConfigBlob.safeParse(JSON.parse(blobRes.bodyText));
    return parsed.success ? (parsed.data.config?.Labels ?? {}) : {};
  }

  private async authedGet(
    url: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<RegistryHttpResponse> {
    const initialHeaders = this.staticToken
      ? { ...headers, authorization: `Bearer ${this.staticToken}` }
      : headers;
    const first = await this.http.get(url, initialHeaders);
    if (first.status === 200) return first;
    const challenge = first.headers["www-authenticate"];
    if (first.status !== 401 || !challenge) {
      throw new RegistryHttpError(first.status, url);
    }
    const token = await this.exchangeBearerToken(challenge);
    const second = await this.http.get(url, {
      ...headers,
      authorization: `Bearer ${token}`,
    });
    if (second.status !== 200) throw new RegistryHttpError(second.status, url);
    return second;
  }

  private async exchangeBearerToken(challenge: string): Promise<string> {
    const tokenUrl = buildBearerTokenUrl(challenge);
    const res = await this.http.get(tokenUrl, { accept: "application/json" });
    if (res.status !== 200) throw new RegistryHttpError(res.status, tokenUrl);
    return extractTokenString(res.bodyText, tokenUrl);
  }
}

function buildBearerTokenUrl(challenge: string): string {
  const realm = /realm="([^"]+)"/.exec(challenge)?.[1];
  if (!realm) {
    throw new Error(
      `Unsupported WWW-Authenticate challenge ${JSON.stringify(challenge)}; expected Bearer realm="..."`,
    );
  }
  const params = new URLSearchParams();
  const service = /service="([^"]+)"/.exec(challenge)?.[1];
  const scope = /scope="([^"]+)"/.exec(challenge)?.[1];
  if (service) params.set("service", service);
  if (scope) params.set("scope", scope);
  return params.size > 0 ? `${realm}?${params.toString()}` : realm;
}

function extractTokenString(bodyText: string, tokenUrl: string): string {
  const body = z
    .object({
      token: z.string().optional(),
      access_token: z.string().optional(),
    })
    .parse(JSON.parse(bodyText));
  const token = body.token ?? body.access_token;
  if (!token) {
    throw new Error(
      `Bearer token response from ${tokenUrl} contained no token; expected { token } or { access_token }`,
    );
  }
  return token;
}
