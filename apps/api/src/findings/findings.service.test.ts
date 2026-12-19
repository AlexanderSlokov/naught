import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaimFactory, ScratchLake } from "../lake/lake-fakes.js";
import { FindingsService } from "./findings.service.js";

const RUN_1 = "44444444-4444-4444-8444-000000000001";
const RUN_2 = "44444444-4444-4444-8444-000000000002";
const T1 = "2026-10-26T10:00:00.000Z";

describe("FindingsService.axes", () => {
  let scratch: ScratchLake;
  let findings: FindingsService;

  beforeEach(async () => {
    scratch = await ScratchLake.create();
    findings = new FindingsService(scratch.lake);
  });

  afterEach(() => scratch.destroy());

  it("distinguishes empty, ready, and unavailable axes", async () => {
    expect(await findings.axes()).toEqual([
      {
        axis: "deps",
        hasData: false,
        state: "empty",
        unavailableReason: null,
        missingSources: [],
      },
      {
        axis: "image",
        hasData: false,
        state: "empty",
        unavailableReason: null,
        missingSources: [],
      },
    ]);

    const at = new ClaimFactory(T1);
    await scratch.seal(RUN_1, T1, [
      at.pinned("pkg:npm/ms@2.1.3", "2.1.3"),
      at.clean("pkg:npm/ms@2.1.3"),
    ]);
    await scratch.seal(
      RUN_2,
      T1,
      [
        {
          observedAt: T1,
          subject: "ghcr.io/acme/api:1.0.0",
          subjectKind: "container",
          container: "ghcr.io/acme/api:1.0.0",
          claimType: "base_image",
          observationKind: "not_assessable",
          notAssessableReason: "missing-declared-digest",
          note: "No build-time digest recorded.",
          sourceId: "oci-image-config",
        },
      ],
      "image",
      {
        unavailableReason:
          "No build-time base image digest was recorded for any image in scope.",
        missingSources: [
          "base-image annotations in the image config",
          "a provenance record from the build",
          "an SBOM naming the base image",
        ],
      },
    );

    expect(await findings.axes()).toEqual([
      {
        axis: "deps",
        hasData: true,
        state: "ready",
        unavailableReason: null,
        missingSources: [],
      },
      {
        axis: "image",
        hasData: false,
        state: "unavailable",
        unavailableReason:
          "No build-time base image digest was recorded for any image in scope.",
        missingSources: [
          "base-image annotations in the image config",
          "a provenance record from the build",
          "an SBOM naming the base image",
        ],
      },
    ]);
  });
});
