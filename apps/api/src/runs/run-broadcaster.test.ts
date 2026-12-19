import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RunBroadcaster } from "./run-broadcaster.js";

const RUN_1 = "99999999-9999-4999-8999-000000000001";
const RUN_2 = "99999999-9999-4999-8999-000000000002";
const SUMMARY = { observed: 1, expected: 1, coverage: 1 };

describe("RunBroadcaster", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("does not report idle while the run after a settled run is in progress", () => {
    const events = new RunBroadcaster();
    events.sealed(RUN_1, SUMMARY, []);
    events.started(RUN_2, new Date("2026-12-19T06:00:00.000Z"));
    vi.advanceTimersByTime(31_000);
    expect(events.snapshot()).toMatchObject({ type: "started", runId: RUN_2 });
  });

  it("reports idle after a settled run when nothing follows it", () => {
    const events = new RunBroadcaster();
    events.sealed(RUN_1, SUMMARY, []);
    vi.advanceTimersByTime(31_000);
    expect(events.snapshot()).toEqual({ type: "idle" });
  });
});
