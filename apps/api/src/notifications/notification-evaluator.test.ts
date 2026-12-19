import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ConfigService } from "@nestjs/config";
import { NaughtConfigService } from "../config/naught-config.service.js";
import { ClaimFactory, ScratchLake } from "../lake/lake-fakes.js";
import { NotificationEvaluator } from "./notification-evaluator.js";
import { FileNotificationLedger } from "./notification-ledger.js";
import type {
  DriftNotification,
  NotificationChannel,
} from "./notification.types.js";

const RUN_1 = "66666666-6666-4666-8666-000000000001";
const RUN_2 = "66666666-6666-4666-8666-000000000002";
const RUN_3 = "66666666-6666-4666-8666-000000000003";
const RUN_4 = "66666666-6666-4666-8666-000000000004";
const T1 = "2026-12-19T10:00:00.000Z";
const T2 = "2026-12-19T11:00:00.000Z";
const T3 = "2026-12-19T12:00:00.000Z";
const T4 = "2026-12-19T13:00:00.000Z";

class FakeEnvConfig {
  constructor(private readonly values: Record<string, string>) {}

  get(key: string): string | undefined {
    return this.values[key];
  }
}

class FakeNotificationChannel implements NotificationChannel {
  readonly delivered: DriftNotification[] = [];

  constructor(private readonly enabled = true) {}

  isEnabled(): boolean {
    return this.enabled;
  }

  async deliver(notification: DriftNotification): Promise<void> {
    this.delivered.push(notification);
  }
}

describe("NotificationEvaluator (ARCHITECTURE §7)", () => {
  let scratch: ScratchLake;
  let channel: FakeNotificationChannel;
  let evaluator: NotificationEvaluator;

  beforeEach(async () => {
    scratch = await ScratchLake.create();
    channel = new FakeNotificationChannel(true);
    const config = new NaughtConfigService(
      new FakeEnvConfig({
        NAUGHT_WEBHOOK_URL: "https://hooks.example.com/naught",
      }) as unknown as ConfigService,
    );
    const ledger = new FileNotificationLedger(scratch.lake);
    evaluator = new NotificationEvaluator(
      scratch.lake,
      config,
      ledger,
      channel,
    );
  });

  afterEach(() => scratch.destroy());

  it("sends no notification when all observed subjects are below threshold", async () => {
    const at = new ClaimFactory(T1);
    await scratch.seal(RUN_1, T1, [
      at.pinned("pkg:npm/ms@2.1.3", "2.1.3"),
      at.clean("pkg:npm/ms@2.1.3"),
    ]);

    const sent = await evaluator.notifyForRun("deps", RUN_1, {
      observed: 1,
      expected: 1,
      coverage: 1,
    });

    expect(sent).toBeNull();
    expect(channel.delivered).toHaveLength(0);
  });

  it("notifies once with coverage on threshold crossing, stays silent on repeat, and fires again if drift worsens", async () => {
    const run1 = new ClaimFactory(T1);
    await scratch.seal(RUN_1, T1, [
      run1.pinned("pkg:npm/lodash@4.17.20", "4.17.20"),
      run1.listed("pkg:npm/lodash@4.17.20", "GHSA-1"),
      run1.pinned("pkg:npm/ms@2.1.3", "2.1.3"),
      run1.unanswered("pkg:npm/ms@2.1.3"),
    ]);

    const first = await evaluator.notifyForRun("deps", RUN_1, {
      observed: 1,
      expected: 2,
      coverage: 0.5,
    });

    expect(first).not.toBeNull();
    expect(first?.coverage).toEqual({
      observed: 1,
      expected: 2,
      coverage: 0.5,
    });
    expect(first?.affectedContainerCount).toBe(1);
    expect(first?.events).toEqual([
      {
        subject: "pkg:npm/lodash@4.17.20",
        affectedContainers: ["/repo/pnpm-lock.yaml"],
        kind: "new_finding",
        previousDrift: null,
        currentDrift: 1,
      },
    ]);

    const run2 = new ClaimFactory(T2);
    await scratch.seal(RUN_2, T2, [
      run2.pinned("pkg:npm/lodash@4.17.20", "4.17.20"),
      run2.listed("pkg:npm/lodash@4.17.20", "GHSA-1"),
    ]);
    const repeated = await evaluator.notifyForRun("deps", RUN_2, {
      observed: 1,
      expected: 1,
      coverage: 1,
    });
    expect(repeated).toBeNull();
    expect(channel.delivered).toHaveLength(1);

    const run3 = new ClaimFactory(T3);
    await scratch.seal(RUN_3, T3, [
      run3.pinned("pkg:npm/lodash@4.17.20", "4.17.20"),
      run3.listed("pkg:npm/lodash@4.17.20", "GHSA-1"),
      run3.listed("pkg:npm/lodash@4.17.20", "GHSA-2"),
    ]);
    const worsened = await evaluator.notifyForRun("deps", RUN_3, {
      observed: 1,
      expected: 1,
      coverage: 1,
    });
    expect(worsened?.events[0]?.kind).toBe("worsened");
    expect(worsened?.events[0]?.currentDrift).toBe(2);
    expect(channel.delivered).toHaveLength(2);

    const run4 = new ClaimFactory(T4);
    await scratch.seal(RUN_4, T4, [
      run4.pinned("pkg:npm/lodash@4.17.20", "4.17.20"),
      run4.clean("pkg:npm/lodash@4.17.20"),
    ]);
    const cleared = await evaluator.notifyForRun("deps", RUN_4, {
      observed: 1,
      expected: 1,
      coverage: 1,
    });
    expect(cleared).toBeNull();
  });
});
