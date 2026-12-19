import { Inject, Injectable, Logger } from "@nestjs/common";
import { ZodError } from "zod";
import {
  coverageOf,
  type Axis,
  type Claim,
  type NotAssessableReason,
  type RunReportInput,
  type Scope,
} from "@naught/shared";
import type { Collector, RunSink } from "./collector.js";
import {
  MISSING_BASE_DIGEST_SOURCES,
  readLocalImageDescriptor,
  resolveDeclaredBaseImage,
  type DeclaredBaseImage,
  type InspectedImageArtifacts,
} from "./declared-base-digest.js";
import {
  parseOciImageRef,
  toBaseImagePurl,
  type OciImageRef,
} from "./oci-ref.js";
import {
  OCI_REGISTRY_CLIENT,
  RegistryHttpError,
  type OciRegistryClient,
  type ResolvedTag,
} from "./oci-registry-client.js";

interface ImageTargetContext {
  readonly observedAt: string;
  readonly target: string;
  readonly sink: RunSink;
}

interface ImageRunTally {
  observed: number;
  declaredFound: number;
}

/**
 * Base image tag drift collector (`image.registry`).
 *
 * Reads each target image's declared build-time base image digest from the
 * three ADR 0004 sources in priority order (OCI base-image annotations, build
 * provenance, SBOM) and compares it against the digest that the same base tag
 * resolves to in its OCI registry right now.
 *
 * When no readable target in scope carries any of the three declared-digest
 * sources, the run reports the axis as unavailable and names all three sources
 * rather than reporting zero drift.
 */
@Injectable()
export class ImageRegistryCollector implements Collector {
  readonly id = "image.registry";
  readonly axis: Axis = "image";
  readonly version = "1.1.0";
  private readonly log = new Logger(ImageRegistryCollector.name);

  constructor(
    @Inject(OCI_REGISTRY_CLIENT) private readonly registry: OciRegistryClient,
  ) {}

  /**
   * Collects base image declaration and current registry tag claims for every
   * target image in `scope.targets`.
   *
   * @example
   * await collector.collect({ targets: ['ghcr.io/acme/api:1.0.0'], since: null }, sink);
   */
  async collect(scope: Scope, sink: RunSink): Promise<RunReportInput> {
    const observedAt = new Date().toISOString();
    const expected = scope.targets.length;
    await sink.expected(expected);
    const tally: ImageRunTally = { observed: 0, declaredFound: 0 };
    const scopeCompleted: string[] = [];

    for (const target of scope.targets) {
      const ctx: ImageTargetContext = { observedAt, target, sink };
      const read = await this.collectTarget(ctx, tally);
      if (read) scopeCompleted.push(target);
    }

    this.log.log(
      JSON.stringify({
        event: "image_collection_finished",
        observed: tally.observed,
        expected,
        declaredFound: tally.declaredFound,
      }),
    );
    return buildImageRunReport(expected, tally, scopeCompleted);
  }

  private async collectTarget(
    ctx: ImageTargetContext,
    tally: ImageRunTally,
  ): Promise<boolean> {
    const artifacts = await this.inspectTarget(ctx);
    if (artifacts === null) return false;
    const declared = resolveDeclaredBaseImage(artifacts);
    if (declared === null) {
      await recordMissingDeclaredDigest(ctx);
      return true;
    }
    tally.declaredFound += 1;
    const answered = await this.observeBaseTag(ctx, declared, artifacts);
    if (answered) tally.observed += 1;
    return true;
  }

  private async observeBaseTag(
    ctx: ImageTargetContext,
    declared: DeclaredBaseImage,
    artifacts: InspectedImageArtifacts,
  ): Promise<boolean> {
    const baseRef = await readBaseRef(ctx, declared);
    if (baseRef === null) return false;
    const subject = toBaseImagePurl(baseRef);
    await recordDeclaredBaseClaim(ctx, subject, declared);
    const current = artifacts.observedBaseDigest
      ? { digest: artifacts.observedBaseDigest, platformDigests: [] }
      : await this.resolveBaseTag(ctx, subject, baseRef);
    if (current === null) return false;
    await recordObservedTagDigest(ctx, subject, declared, current);
    return true;
  }

  private async inspectTarget(
    ctx: ImageTargetContext,
  ): Promise<InspectedImageArtifacts | null> {
    try {
      if (ctx.target.endsWith(".image.json")) {
        return await readLocalImageDescriptor(ctx.target);
      }
      return await this.registry.inspectTargetImage(
        parseOciImageRef(ctx.target),
      );
    } catch (err) {
      await recordUnreadableTarget(ctx, err);
      return null;
    }
  }

  private async resolveBaseTag(
    ctx: ImageTargetContext,
    subject: string,
    baseRef: OciImageRef,
  ): Promise<ResolvedTag | null> {
    try {
      return await this.registry.resolveTag(baseRef);
    } catch (err) {
      await recordUnreachableBaseTag(ctx, subject, err);
      return null;
    }
  }
}

/**
 * The base image name comes from the target image, so it can be anything. A
 * name that is not an image reference is one blind spot, not a failed run.
 */
async function readBaseRef(
  ctx: ImageTargetContext,
  declared: DeclaredBaseImage,
): Promise<OciImageRef | null> {
  try {
    return parseOciImageRef(declared.baseImageRef);
  } catch (err) {
    await ctx.sink.claim({
      observedAt: ctx.observedAt,
      subject: ctx.target,
      subjectKind: "container",
      container: ctx.target,
      claimType: "base_image",
      observationKind: "not_assessable",
      notAssessableReason: "unparseable",
      note: err instanceof Error ? err.message : String(err),
      sourceId: declared.sourceId,
    });
    return null;
  }
}

function buildImageRunReport(
  expected: number,
  tally: ImageRunTally,
  scopeCompleted: string[],
): RunReportInput {
  const allMissingDeclared =
    scopeCompleted.length > 0 && tally.declaredFound === 0;
  return {
    observed: tally.observed,
    expected,
    coverage: coverageOf(tally.observed, expected),
    scopeCompleted,
    unavailableReason: allMissingDeclared
      ? "No build-time base image digest can be determined for any image that Naught read."
      : null,
    missingSources: allMissingDeclared ? [...MISSING_BASE_DIGEST_SOURCES] : [],
  };
}

async function recordDeclaredBaseClaim(
  ctx: ImageTargetContext,
  subject: string,
  declared: DeclaredBaseImage,
): Promise<void> {
  await ctx.sink.claim({
    observedAt: ctx.observedAt,
    subject,
    subjectKind: "base_image_tag",
    container: ctx.target,
    claimType: "base_image",
    claimValue: {
      baseImage: declared.baseImageRef,
      declared: declared.declaredDigest,
    },
    observationKind: "observed",
    sourceId: declared.sourceId,
  });
}

/**
 * A tag that still lists the declared digest has not moved, whether the build
 * recorded the index digest or the digest of one platform in that index.
 * `tagDigest` keeps what the tag itself points to when the two differ.
 */
async function recordObservedTagDigest(
  ctx: ImageTargetContext,
  subject: string,
  declared: DeclaredBaseImage,
  current: ResolvedTag,
): Promise<void> {
  const stillListed = current.platformDigests.includes(declared.declaredDigest);
  const claimValue = stillListed
    ? { observed: declared.declaredDigest, tagDigest: current.digest }
    : { observed: current.digest };
  await ctx.sink.claim({
    observedAt: ctx.observedAt,
    subject,
    subjectKind: "base_image_tag",
    container: ctx.target,
    claimType: "tag_digest",
    claimValue,
    observationKind: "observed",
    sourceId: "oci-registry",
  });
}

async function recordMissingDeclaredDigest(
  ctx: ImageTargetContext,
): Promise<void> {
  await ctx.sink.claim({
    observedAt: ctx.observedAt,
    subject: ctx.target,
    subjectKind: "container",
    container: ctx.target,
    claimType: "base_image",
    observationKind: "not_assessable",
    notAssessableReason: "missing-declared-digest",
    note: `Naught cannot determine one build-time base image digest. The image needs one of: ${MISSING_BASE_DIGEST_SOURCES.join(", ")}.`,
    sourceId: "oci-image-config",
  });
}

async function recordUnreadableTarget(
  ctx: ImageTargetContext,
  err: unknown,
): Promise<void> {
  const { reason, note } = classifyTargetError(err);
  const claim: Claim = {
    observedAt: ctx.observedAt,
    subject: ctx.target,
    subjectKind: "container",
    container: null,
    claimType: "base_image",
    observationKind: "not_assessable",
    notAssessableReason: reason,
    note,
    sourceId: "oci-registry",
  };
  await ctx.sink.claim(claim);
}

async function recordUnreachableBaseTag(
  ctx: ImageTargetContext,
  subject: string,
  err: unknown,
): Promise<void> {
  const { reason, note } = classifyTargetError(err);
  await ctx.sink.claim({
    observedAt: ctx.observedAt,
    subject,
    subjectKind: "base_image_tag",
    container: ctx.target,
    claimType: "tag_digest",
    observationKind: "not_assessable",
    notAssessableReason: reason,
    note,
    sourceId: "oci-registry",
  });
}

function classifyTargetError(err: unknown): {
  reason: NotAssessableReason;
  note: string;
} {
  const note = err instanceof Error ? err.message : String(err);
  if (err instanceof RegistryHttpError) {
    if (err.status === 401 || err.status === 403) {
      return { reason: "access-denied", note };
    }
    if (err.status === 429) {
      return { reason: "rate-limited", note };
    }
    return { reason: "unreachable-upstream", note };
  }
  const malformed = err instanceof SyntaxError || err instanceof ZodError;
  if (malformed || /Invalid OCI|Invalid image descriptor/.test(note)) {
    return { reason: "unparseable", note };
  }
  return { reason: "unreachable-upstream", note };
}
