import { Inject, Injectable, Logger } from "@nestjs/common";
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
import { parseOciImageRef, toBaseImagePurl } from "./oci-ref.js";
import {
  OCI_REGISTRY_CLIENT,
  RegistryHttpError,
  type OciRegistryClient,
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
  readonly version = "1.0.0";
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

  private async observeBaseTag(
    ctx: ImageTargetContext,
    declared: DeclaredBaseImage,
    artifacts: InspectedImageArtifacts,
  ): Promise<boolean> {
    const baseRef = parseOciImageRef(declared.baseImageRef);
    const subject = toBaseImagePurl(baseRef);
    await recordDeclaredBaseClaim(ctx, subject, declared);
    try {
      const currentDigest =
        artifacts.observedBaseDigest ??
        (await this.registry.resolveTagDigest(baseRef));
      await recordObservedTagDigest(ctx, subject, currentDigest);
      return true;
    } catch (err) {
      await recordUnreachableBaseTag(ctx, subject, err);
      return false;
    }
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
      ? "No build-time base image digest was recorded for any image in scope."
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

async function recordObservedTagDigest(
  ctx: ImageTargetContext,
  subject: string,
  observedDigest: string,
): Promise<void> {
  await ctx.sink.claim({
    observedAt: ctx.observedAt,
    subject,
    subjectKind: "base_image_tag",
    container: ctx.target,
    claimType: "tag_digest",
    claimValue: { observed: observedDigest },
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
    note: `No build-time digest recorded; requires one of: ${MISSING_BASE_DIGEST_SOURCES.join(", ")}.`,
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
  if (/Invalid OCI|Invalid image descriptor|SyntaxError/i.test(note)) {
    return { reason: "unparseable", note };
  }
  return { reason: "unreachable-upstream", note };
}
