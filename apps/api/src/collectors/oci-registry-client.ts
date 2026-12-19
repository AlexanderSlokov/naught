import { createHash } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";
import {
  resolveDeclaredBaseImage,
  type InspectedImageArtifacts,
} from "./declared-base-digest.js";
import {
  OciManifestBody,
  attestationFor,
  platformManifestOf,
  provenanceLayerOf,
  type ManifestDescriptor,
} from "./oci-manifest.js";
import { registryHostOf, type OciImageRef } from "./oci-ref.js";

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

/**
 * Everything one tag points to right now. A multi-platform tag points to an
 * index, and the index lists one manifest per platform. A build can record
 * either digest as its base, so a comparison needs both.
 */
export interface ResolvedTag {
  readonly digest: string;
  readonly platformDigests: readonly string[];
}

export interface OciRegistryClient {
  inspectTargetImage(ref: OciImageRef): Promise<InspectedImageArtifacts>;
  resolveTag(ref: OciImageRef): Promise<ResolvedTag>;
}

const MANIFEST_ACCEPT = [
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
].join(", ");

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
  private readonly staticToken: StaticRegistryToken | null;

  constructor(
    @Optional()
    @Inject(REGISTRY_HTTP_TRANSPORT)
    private readonly http: RegistryHttpTransport = new FetchRegistryHttpTransport(),
  ) {
    this.staticToken = readStaticToken(process.env);
  }

  /**
   * Reads what an image in a registry records about its own base image.
   *
   * Reads the cheapest source first and stops when one source is sufficient:
   * annotations in the image index, then annotations and labels of the
   * platform image, then the BuildKit provenance attestation.
   *
   * An SBOM attestation is not read. `sbom` is always `null` here.
   *
   * @example
   * await client.inspectTargetImage(parseOciImageRef('ghcr.io/acme/api:1.0.0'));
   */
  async inspectTargetImage(ref: OciImageRef): Promise<InspectedImageArtifacts> {
    const root = await this.fetchManifest(ref, ref.digest ?? ref.tag);
    const platform = platformManifestOf(root);
    if (platform === null) {
      return annotationsOnly(await this.imageAnnotations(ref, root));
    }
    const listed = { ...root.annotations, ...platform.annotations };
    const fromIndex = annotationsOnly(listed);
    if (resolveDeclaredBaseImage(fromIndex) !== null) return fromIndex;

    const image = await this.fetchManifest(ref, platform.digest);
    const own = await this.imageAnnotations(ref, image);
    const fromImage = annotationsOnly({ ...own, ...listed });
    if (resolveDeclaredBaseImage(fromImage) !== null) return fromImage;
    const provenance = await this.fetchProvenance(ref, root, platform);
    return { ...fromImage, provenance };
  }

  /**
   * Resolves the digests that an OCI tag points to right now.
   *
   * @example
   * await client.resolveTag(parseOciImageRef('node:22-bookworm-slim'));
   */
  async resolveTag(ref: OciImageRef): Promise<ResolvedTag> {
    const res = await this.getManifest(ref, ref.tag);
    const manifest = OciManifestBody.parse(JSON.parse(res.bodyText));
    return {
      digest: digestOfResponse(res),
      platformDigests: (manifest.manifests ?? []).map((m) => m.digest),
    };
  }

  private getManifest(
    ref: OciImageRef,
    reference: string,
  ): Promise<RegistryHttpResponse> {
    const url = `https://${ref.registry}/v2/${ref.repository}/manifests/${reference}`;
    return this.authedGet(url, { accept: MANIFEST_ACCEPT });
  }

  private async fetchManifest(
    ref: OciImageRef,
    reference: string,
  ): Promise<OciManifestBody> {
    const res = await this.getManifest(ref, reference);
    return OciManifestBody.parse(JSON.parse(res.bodyText));
  }

  private async fetchJsonBlob(
    ref: OciImageRef,
    digest: string,
    accept: string,
  ): Promise<unknown> {
    const url = `https://${ref.registry}/v2/${ref.repository}/blobs/${digest}`;
    const res = await this.authedGet(url, { accept });
    return JSON.parse(res.bodyText) as unknown;
  }

  /** Config labels with the manifest annotations on top of them. */
  private async imageAnnotations(
    ref: OciImageRef,
    manifest: OciManifestBody,
  ): Promise<Record<string, string>> {
    if (!manifest.config) return { ...manifest.annotations };
    const blob = await this.fetchJsonBlob(
      ref,
      manifest.config.digest,
      "application/vnd.oci.image.config.v1+json, application/json",
    );
    const parsed = OciConfigBlob.safeParse(blob);
    const labels = parsed.success ? parsed.data.config?.Labels : null;
    return { ...labels, ...manifest.annotations };
  }

  private async fetchProvenance(
    ref: OciImageRef,
    index: OciManifestBody,
    platform: ManifestDescriptor,
  ): Promise<unknown> {
    const attestation = attestationFor(index, platform);
    if (attestation === null) return null;
    const layers = await this.fetchManifest(ref, attestation.digest);
    const layer = provenanceLayerOf(layers);
    if (layer === null) return null;
    return this.fetchJsonBlob(
      ref,
      layer.digest,
      "application/vnd.in-toto+json, application/json",
    );
  }

  private async authedGet(
    url: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<RegistryHttpResponse> {
    const initialHeaders =
      this.staticToken?.host === new URL(url).host
        ? { ...headers, authorization: `Bearer ${this.staticToken.token}` }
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

interface StaticRegistryToken {
  readonly host: string;
  readonly token: string;
}

/**
 * The token is bound to one host. An image names its own base image, so the
 * image author chooses which registry Naught calls next. A token that Naught
 * sends to every registry is a token that any image author can collect.
 */
function readStaticToken(env: NodeJS.ProcessEnv): StaticRegistryToken | null {
  const token = env["NAUGHT_REGISTRY_TOKEN"]?.trim();
  if (!token) return null;
  const host = env["NAUGHT_REGISTRY_HOST"]?.trim();
  if (!host || host.includes("/")) {
    throw new Error(
      `NAUGHT_REGISTRY_TOKEN is set and NAUGHT_REGISTRY_HOST is ${JSON.stringify(host ?? null)}; expected the one registry host that receives the token, for example "ghcr.io"`,
    );
  }
  return { host: registryHostOf(host), token };
}

function annotationsOnly(
  annotations: Record<string, string>,
): InspectedImageArtifacts {
  return { annotations, provenance: null, sbom: null };
}

function digestOfResponse(res: RegistryHttpResponse): string {
  const stated = res.headers["docker-content-digest"]?.trim();
  if (stated && /^sha256:[0-9a-f]{64}$/.test(stated)) return stated;
  return `sha256:${createHash("sha256").update(res.bodyText).digest("hex")}`;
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
