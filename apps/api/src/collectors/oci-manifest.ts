import { z } from "zod";

const ManifestDescriptor = z.object({
  digest: z.string().min(1),
  annotations: z.record(z.string(), z.string()).optional(),
  platform: z.object({ os: z.string(), architecture: z.string() }).optional(),
});
export type ManifestDescriptor = z.infer<typeof ManifestDescriptor>;

/**
 * The fields that Naught reads from an image manifest or an image index. One
 * schema covers both, because a tag can point to either.
 */
export const OciManifestBody = z.object({
  annotations: z.record(z.string(), z.string()).optional(),
  config: z.object({ digest: z.string().min(1) }).optional(),
  manifests: z.array(ManifestDescriptor).optional(),
  layers: z.array(ManifestDescriptor).optional(),
});
export type OciManifestBody = z.infer<typeof OciManifestBody>;

/**
 * The image that stands for a multi-platform index: `linux/amd64` when the
 * index has it, and the first image when it does not. Returns `null` when the
 * manifest is not an index.
 *
 * @example
 * platformManifestOf(index)?.digest; // 'sha256:...'
 */
export function platformManifestOf(
  manifest: OciManifestBody,
): ManifestDescriptor | null {
  const images = (manifest.manifests ?? []).filter((m) => !isAttestation(m));
  const preferred = images.find(
    (m) => m.platform?.os === "linux" && m.platform.architecture === "amd64",
  );
  return preferred ?? images[0] ?? null;
}

/**
 * The BuildKit attestation manifest that describes `image`, or `null`.
 *
 * @example
 * attestationFor(index, platformManifestOf(index));
 */
export function attestationFor(
  index: OciManifestBody,
  image: ManifestDescriptor,
): ManifestDescriptor | null {
  const found = (index.manifests ?? []).find(
    (m) =>
      isAttestation(m) &&
      m.annotations?.["vnd.docker.reference.digest"] === image.digest,
  );
  return found ?? null;
}

/**
 * The SLSA provenance layer of an attestation manifest, or `null`.
 *
 * @example
 * provenanceLayerOf(attestation)?.digest; // 'sha256:...'
 */
export function provenanceLayerOf(
  attestation: OciManifestBody,
): ManifestDescriptor | null {
  const found = (attestation.layers ?? []).find((layer) =>
    layer.annotations?.["in-toto.io/predicate-type"]?.startsWith(
      "https://slsa.dev/provenance/",
    ),
  );
  return found ?? null;
}

function isAttestation(descriptor: ManifestDescriptor): boolean {
  return (
    descriptor.annotations?.["vnd.docker.reference.type"] ===
    "attestation-manifest"
  );
}
