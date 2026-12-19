import { readFile } from "node:fs/promises";
import { z } from "zod";

/**
 * The three sources ADR 0004 accepts for a build-time base image digest, in
 * operator-facing ASD-STE100 phrasing.
 */
export const MISSING_BASE_DIGEST_SOURCES = [
  "base-image annotations in the image config",
  "a provenance record from the build",
  "an SBOM naming the base image",
] as const;

export type DeclaredBaseDigestSource =
  "oci-image-config" | "build-provenance" | "sbom";

export interface InspectedImageArtifacts {
  readonly annotations: Readonly<Record<string, string>>;
  readonly provenance: unknown;
  readonly sbom: unknown;
  readonly observedBaseDigest?: string | null;
}

export interface DeclaredBaseImage {
  readonly baseImageRef: string;
  readonly declaredDigest: string;
  readonly sourceId: DeclaredBaseDigestSource;
}

const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
const HEX_64 = /^[0-9a-f]{64}$/i;

const LocalImageDescriptor = z.object({
  imageRef: z.string().min(1),
  annotations: z.record(z.string(), z.string()).default({}),
  provenance: z.unknown().default(null),
  sbom: z.unknown().default(null),
  observedBaseDigest: z.string().regex(SHA256_DIGEST).nullable().default(null),
});

/**
 * Resolves the declared build-time base image reference and digest from the
 * first available ADR 0004 source:
 * 1. OCI base-image annotations (`org.opencontainers.image.base.*`)
 * 2. Build provenance record (SLSA v1.0 or v0.2)
 * 3. SBOM document (CycloneDX or SPDX)
 *
 * Returns `null` when none of the three sources carries both a base image name
 * and a valid `sha256` digest.
 *
 * @example
 * resolveDeclaredBaseImage({
 *   annotations: {
 *     'org.opencontainers.image.base.name': 'node:22-bookworm-slim',
 *     'org.opencontainers.image.base.digest': 'sha256:' + 'a'.repeat(64),
 *   },
 *   provenance: null,
 *   sbom: null,
 * });
 */
export function resolveDeclaredBaseImage(
  artifacts: InspectedImageArtifacts,
): DeclaredBaseImage | null {
  return (
    fromImageAnnotations(artifacts.annotations) ??
    fromBuildProvenance(artifacts.provenance) ??
    fromSbomDocument(artifacts.sbom)
  );
}

/**
 * Reads a local `.image.json` descriptor file used for deterministic fixtures
 * and CI artifact inspections.
 *
 * @example
 * await readLocalImageDescriptor('fixtures/images/annotated-moved.image.json');
 */
export async function readLocalImageDescriptor(
  filePath: string,
): Promise<InspectedImageArtifacts> {
  const rawText = await readFile(filePath, "utf8");
  const parsedJson: unknown = JSON.parse(rawText);
  const parsed = LocalImageDescriptor.safeParse(parsedJson);
  if (!parsed.success) {
    throw new Error(
      `Invalid image descriptor in ${filePath} (${parsed.error.message}); expected { imageRef, annotations?, provenance?, sbom? }`,
    );
  }
  return parsed.data;
}

function fromImageAnnotations(
  annotations: Readonly<Record<string, string>>,
): DeclaredBaseImage | null {
  const baseName = annotations["org.opencontainers.image.base.name"]?.trim();
  const baseDigest =
    annotations["org.opencontainers.image.base.digest"]?.trim();
  if (!baseName || !baseDigest || !SHA256_DIGEST.test(baseDigest)) {
    return null;
  }
  return {
    baseImageRef: baseName,
    declaredDigest: baseDigest,
    sourceId: "oci-image-config",
  };
}

const ProvenanceDependency = z.object({
  uri: z.string().min(1),
  digest: z.object({ sha256: z.string().regex(HEX_64) }),
  annotations: z.record(z.string(), z.unknown()).optional(),
});

function fromBuildProvenance(provenance: unknown): DeclaredBaseImage | null {
  const deps = extractProvenanceDependencies(provenance);
  for (const item of deps) {
    const parsed = ProvenanceDependency.safeParse(item);
    if (!parsed.success) continue;
    const baseRef = ociUriToImageRef(parsed.data.uri);
    if (baseRef === null) continue;
    return {
      baseImageRef: baseRef,
      declaredDigest: `sha256:${parsed.data.digest.sha256.toLowerCase()}`,
      sourceId: "build-provenance",
    };
  }
  return null;
}

function extractProvenanceDependencies(provenance: unknown): unknown[] {
  if (typeof provenance !== "object" || provenance === null) return [];
  const root = provenance as Record<string, unknown>;
  const predicate =
    typeof root["predicate"] === "object" && root["predicate"] !== null
      ? (root["predicate"] as Record<string, unknown>)
      : root;
  const buildDef =
    typeof predicate["buildDefinition"] === "object" &&
    predicate["buildDefinition"] !== null
      ? (predicate["buildDefinition"] as Record<string, unknown>)
      : null;
  const v1Deps = buildDef?.["resolvedDependencies"];
  if (Array.isArray(v1Deps)) return v1Deps;
  const v02Materials = predicate["materials"];
  return Array.isArray(v02Materials) ? v02Materials : [];
}

function fromSbomDocument(sbom: unknown): DeclaredBaseImage | null {
  if (typeof sbom !== "object" || sbom === null) return null;
  const doc = sbom as Record<string, unknown>;
  if (Array.isArray(doc["components"])) {
    return fromCycloneDxComponents(doc["components"]);
  }
  if (Array.isArray(doc["packages"])) {
    return fromSpdxPackages(doc["packages"]);
  }
  return null;
}

const CycloneDxComponent = z.object({
  type: z.string().optional(),
  name: z.string().min(1),
  version: z.string().optional(),
  purl: z.string().optional(),
  hashes: z
    .array(z.object({ alg: z.string(), content: z.string() }))
    .default([]),
});

function fromCycloneDxComponents(
  components: readonly unknown[],
): DeclaredBaseImage | null {
  for (const raw of components) {
    const comp = CycloneDxComponent.safeParse(raw);
    if (!comp.success) continue;
    const sha = comp.data.hashes.find(
      (h) => h.alg.toUpperCase() === "SHA-256" && HEX_64.test(h.content),
    );
    const ref =
      (comp.data.purl ? ociUriToImageRef(comp.data.purl) : null) ??
      (comp.data.type === "container" &&
      comp.data.version &&
      !comp.data.version.startsWith("sha256:")
        ? `${comp.data.name}:${comp.data.version}`
        : null);
    if (sha && ref) {
      return {
        baseImageRef: ref,
        declaredDigest: `sha256:${sha.content.toLowerCase()}`,
        sourceId: "sbom",
      };
    }
  }
  return null;
}

const SpdxPackage = z.object({
  name: z.string().min(1),
  versionInfo: z.string().optional(),
  primaryPackagePurpose: z.string().optional(),
  checksums: z
    .array(z.object({ algorithm: z.string(), checksumValue: z.string() }))
    .default([]),
  externalRefs: z
    .array(
      z.object({ referenceType: z.string(), referenceLocator: z.string() }),
    )
    .default([]),
});

function fromSpdxPackages(
  packages: readonly unknown[],
): DeclaredBaseImage | null {
  for (const raw of packages) {
    const pkg = SpdxPackage.safeParse(raw);
    if (!pkg.success) continue;
    const sha = pkg.data.checksums.find(
      (c) =>
        c.algorithm.toUpperCase() === "SHA256" && HEX_64.test(c.checksumValue),
    );
    const purlLoc = pkg.data.externalRefs.find(
      (r) => r.referenceType === "purl",
    )?.referenceLocator;
    const ref =
      (purlLoc ? ociUriToImageRef(purlLoc) : null) ??
      (pkg.data.primaryPackagePurpose === "CONTAINER" && pkg.data.versionInfo
        ? `${pkg.data.name}:${pkg.data.versionInfo}`
        : null);
    if (sha && ref) {
      return {
        baseImageRef: ref,
        declaredDigest: `sha256:${sha.checksumValue.toLowerCase()}`,
        sourceId: "sbom",
      };
    }
  }
  return null;
}

function ociUriToImageRef(uri: string): string | null {
  if (uri.startsWith("oci://") || uri.startsWith("docker://")) {
    const stripped = uri.replace(/^(oci|docker):\/\//, "").split("@")[0] ?? "";
    return stripped.includes(":") ? stripped : null;
  }
  if (!uri.startsWith("pkg:oci/")) return null;
  const queryIndex = uri.indexOf("?");
  if (queryIndex === -1) return null;
  const params = new URLSearchParams(uri.slice(queryIndex + 1));
  const repoUrl = params.get("repository_url");
  const tag = params.get("tag");
  return repoUrl && tag ? `${repoUrl}:${tag}` : null;
}
