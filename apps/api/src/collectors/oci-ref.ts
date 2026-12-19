/**
 * Parsed components of an OCI container image reference.
 */
export interface OciImageRef {
  readonly registry: string;
  readonly repository: string;
  readonly tag: string;
  readonly digest: string | null;
}

const DOCKER_HUB_REGISTRY = "registry-1.docker.io";
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;

/**
 * Parses an OCI image reference into registry, repository, tag, and optional
 * digest, normalizing Docker Hub shorthand names.
 *
 * @example
 * parseOciImageRef('node:22-bookworm-slim');
 * // { registry: 'registry-1.docker.io', repository: 'library/node', tag: '22-bookworm-slim', digest: null }
 */
export function parseOciImageRef(rawRef: string): OciImageRef {
  const trimmed = rawRef.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) {
    throw invalidRefError(rawRef);
  }
  const [withoutDigest, digestPart] = splitAtDigest(trimmed, rawRef);
  const { registry, pathAndTag } = splitRegistryHost(withoutDigest);
  const { repository, tag } = splitRepositoryAndTag(
    registry,
    pathAndTag,
    rawRef,
  );
  return { registry, repository, tag, digest: digestPart };
}

/**
 * The host that serves the registry API for a host name in an image reference.
 * Docker Hub has three names and one API host.
 *
 * @example
 * registryHostOf('docker.io'); // 'registry-1.docker.io'
 */
export function registryHostOf(host: string): string {
  return host === "docker.io" || host === "index.docker.io"
    ? DOCKER_HUB_REGISTRY
    : host;
}

/**
 * Formats an `OciImageRef` as a canonical Package URL (`pkg:oci/...`) keyed by
 * repository and mutable tag so consecutive runs track the same tag over time.
 *
 * @example
 * toBaseImagePurl(parseOciImageRef('node:22-bookworm-slim'));
 * // 'pkg:oci/node?repository_url=docker.io/library/node&tag=22-bookworm-slim'
 */
export function toBaseImagePurl(ref: OciImageRef): string {
  const displayHost =
    ref.registry === DOCKER_HUB_REGISTRY ? "docker.io" : ref.registry;
  const segments = ref.repository.split("/");
  const imageName = segments[segments.length - 1] ?? ref.repository;
  const repoUrl = `${displayHost}/${ref.repository}`;
  return `pkg:oci/${imageName}?repository_url=${repoUrl}&tag=${encodeURIComponent(ref.tag)}`;
}

function splitAtDigest(
  trimmed: string,
  original: string,
): [string, string | null] {
  const atIndex = trimmed.indexOf("@");
  if (atIndex === -1) return [trimmed, null];
  const before = trimmed.slice(0, atIndex);
  const digest = trimmed.slice(atIndex + 1);
  if (before.length === 0 || !SHA256_PATTERN.test(digest)) {
    throw invalidRefError(original);
  }
  return [before, digest];
}

function splitRegistryHost(withoutDigest: string): {
  registry: string;
  pathAndTag: string;
} {
  const slashIndex = withoutDigest.indexOf("/");
  if (slashIndex === -1) {
    return { registry: DOCKER_HUB_REGISTRY, pathAndTag: withoutDigest };
  }
  const firstSegment = withoutDigest.slice(0, slashIndex);
  const isExplicitHost =
    firstSegment.includes(".") ||
    firstSegment.includes(":") ||
    firstSegment === "localhost";
  if (!isExplicitHost) {
    return { registry: DOCKER_HUB_REGISTRY, pathAndTag: withoutDigest };
  }
  return {
    registry: registryHostOf(firstSegment),
    pathAndTag: withoutDigest.slice(slashIndex + 1),
  };
}

function splitRepositoryAndTag(
  registry: string,
  pathAndTag: string,
  original: string,
): { repository: string; tag: string } {
  const colonIndex = pathAndTag.lastIndexOf(":");
  const rawRepo =
    colonIndex === -1 ? pathAndTag : pathAndTag.slice(0, colonIndex);
  const tag = colonIndex === -1 ? "latest" : pathAndTag.slice(colonIndex + 1);
  if (rawRepo.length === 0 || tag.length === 0 || tag.includes("/")) {
    throw invalidRefError(original);
  }
  const repository =
    registry === DOCKER_HUB_REGISTRY && !rawRepo.includes("/")
      ? `library/${rawRepo}`
      : rawRepo;
  return { repository, tag };
}

function invalidRefError(rawRef: string): Error {
  return new Error(
    `Invalid OCI image reference ${JSON.stringify(rawRef)}; expected <registry>/<repository>:<tag>[@sha256:<64-hex>]`,
  );
}
