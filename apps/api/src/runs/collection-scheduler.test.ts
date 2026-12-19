import { describe, expect, it } from "vitest";
import type { Axis, RunTicket } from "@naught/shared";
import { RunInFlightError } from "./collection-starter.js";
import {
  CollectionScheduler,
  type AxisRunStarter,
  type ScheduledAxisSource,
} from "./collection-scheduler.js";
import { matchesCronUtc, validateCronExpression } from "./cron-matcher.js";

class FakeScheduledAxisSource implements ScheduledAxisSource {
  constructor(private readonly crons: Partial<Record<Axis, string>> = {}) {}

  cronFor(axis: Axis): string | null {
    return this.crons[axis] ?? null;
  }
}

class FakeAxisRunStarter implements AxisRunStarter {
  readonly started: Axis[] = [];
  private failure: Error | null = null;

  failNextWith(err: Error): void {
    this.failure = err;
  }

  async start(axis: Axis): Promise<RunTicket> {
    if (this.failure) {
      const err = this.failure;
      this.failure = null;
      throw err;
    }
    this.started.push(axis);
    return {
      runId: "77777777-7777-4777-8777-777777777777",
      collectorId: axis === "deps" ? "deps.osv" : "image.registry",
      axis,
      targets: ["pnpm-lock.yaml"],
    };
  }
}

describe("cron-matcher", () => {
  it("matches standard 5-field UTC expressions including steps and ranges", () => {
    expect(
      matchesCronUtc("0 */6 * * *", new Date("2026-12-19T12:00:45.000Z")),
    ).toBe(true);
    expect(
      matchesCronUtc("0 */6 * * *", new Date("2026-12-19T13:00:00.000Z")),
    ).toBe(false);
    expect(
      matchesCronUtc("15 9 * * 1-6", new Date("2026-12-19T09:15:00.000Z")),
    ).toBe(true);
  });

  it("rejects malformed cron expressions with a clear expected shape", () => {
    expect(() => validateCronExpression("every 5m")).toThrow(
      /Invalid cron expression "every 5m"/,
    );
  });
});

describe("CollectionScheduler", () => {
  it("starts due axes once per UTC minute and deduplicates repeated polls in the same minute", async () => {
    const schedules = new FakeScheduledAxisSource({ deps: "0 6 * * *" });
    const starter = new FakeAxisRunStarter();
    const scheduler = new CollectionScheduler(schedules, starter);
    scheduler.onModuleInit();

    const first = await scheduler.evaluateAt(
      new Date("2026-12-19T06:00:05.000Z"),
    );
    const second = await scheduler.evaluateAt(
      new Date("2026-12-19T06:00:35.000Z"),
    );

    expect(first).toEqual(["deps"]);
    expect(second).toEqual([]);
    expect(starter.started).toEqual(["deps"]);
  });

  it("skips cleanly without throwing when a run is already in flight", async () => {
    const schedules = new FakeScheduledAxisSource({ deps: "* * * * *" });
    const starter = new FakeAxisRunStarter();
    starter.failNextWith(
      new RunInFlightError("88888888-8888-4888-8888-888888888888", "deps.osv"),
    );
    const scheduler = new CollectionScheduler(schedules, starter);

    const triggered = await scheduler.evaluateAt(
      new Date("2026-12-19T06:01:00.000Z"),
    );
    expect(triggered).toEqual([]);
  });
});
