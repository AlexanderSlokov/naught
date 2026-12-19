import { Inject, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { Axis, type RunTicket } from "@naught/shared";
import { NaughtConfigService } from "../config/naught-config.service.js";
import {
  CollectionStarter,
  NoRecordedScopeError,
  RunInFlightError,
} from "./collection-starter.js";
import {
  matchesCronUtc,
  utcMinuteKey,
  validateCronExpression,
} from "./cron-matcher.js";

export interface ScheduledAxisSource {
  cronFor(axis: Axis): string | null;
}

export interface AxisRunStarter {
  start(axis: Axis): Promise<RunTicket>;
}

/**
 * Triggers configured axis collections automatically on their 5-field UTC cron
 * schedule without operator intervention.
 *
 * Checks every 30 seconds and deduplicates by `(axis, YYYY-MM-DDTHH:MM)` so
 * each matching UTC minute enqueues at most one run.
 */
@Injectable()
export class CollectionScheduler implements OnModuleInit {
  private readonly log = new Logger(CollectionScheduler.name);
  private readonly lastFiredByAxis = new Map<Axis, string>();

  constructor(
    @Inject(NaughtConfigService)
    private readonly schedules: ScheduledAxisSource,
    @Inject(CollectionStarter)
    private readonly starter: AxisRunStarter,
  ) {}

  onModuleInit(): void {
    for (const axis of Axis.options) {
      const expr = this.schedules.cronFor(axis);
      if (expr !== null) validateCronExpression(expr);
    }
  }

  @Interval(30_000)
  async pollClock(): Promise<void> {
    await this.evaluateAt(new Date());
  }

  /**
   * Evaluates every axis schedule at `now` and starts due runs.
   *
   * @example
   * await scheduler.evaluateAt(new Date('2026-12-19T06:00:05.000Z'));
   */
  async evaluateAt(now: Date): Promise<Axis[]> {
    const minuteKey = utcMinuteKey(now);
    const triggered: Axis[] = [];
    for (const axis of Axis.options) {
      const fired = await this.tryAxisAt(axis, now, minuteKey);
      if (fired) triggered.push(axis);
    }
    return triggered;
  }

  private async tryAxisAt(
    axis: Axis,
    now: Date,
    minuteKey: string,
  ): Promise<boolean> {
    const expr = this.schedules.cronFor(axis);
    if (expr === null) return false;
    if (this.lastFiredByAxis.get(axis) === minuteKey) return false;
    if (!matchesCronUtc(expr, now)) return false;
    this.lastFiredByAxis.set(axis, minuteKey);
    return this.enqueueScheduledRun(axis, minuteKey);
  }

  private async enqueueScheduledRun(
    axis: Axis,
    minuteKey: string,
  ): Promise<boolean> {
    try {
      const ticket = await this.starter.start(axis);
      this.log.log(
        JSON.stringify({
          event: "scheduled_run_enqueued",
          axis,
          runId: ticket.runId,
          minuteKey,
        }),
      );
      return true;
    } catch (err) {
      this.logSkippedSchedule(axis, minuteKey, err);
      return false;
    }
  }

  private logSkippedSchedule(
    axis: Axis,
    minuteKey: string,
    err: unknown,
  ): void {
    const reason =
      err instanceof RunInFlightError
        ? "run_in_flight"
        : err instanceof NoRecordedScopeError
          ? "no_recorded_scope"
          : "unexpected_error";
    const message = err instanceof Error ? err.message : String(err);
    this.log.warn(
      JSON.stringify({
        event: "scheduled_run_skipped",
        axis,
        minuteKey,
        reason,
        message,
      }),
    );
  }
}
