import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  EMPTY_NAUGHT_CONFIG,
  parseNaughtConfigText,
  type Axis,
  type AxisScopeConfig,
  type NaughtConfig,
  type Scope,
} from "@naught/shared";
import type { ScopeConfigSource } from "../runs/latest-scope.js";

export const DEFAULT_CONFIG_FILENAME = "naught.config.json";

/**
 * Loads `naught.config.json` once at startup and exposes typed accessors for
 * axis scopes, cron schedules, drift thresholds, and notification webhooks.
 *
 * Environment variables (`NAUGHT_CONFIG_PATH`, `NAUGHT_SCHEDULE_CRON`,
 * `NAUGHT_WEBHOOK_URL`) override file defaults per ARCHITECTURE §8.
 */
@Injectable()
export class NaughtConfigService implements ScopeConfigSource {
  private readonly loaded: NaughtConfig;
  private readonly envCron: string | null;
  private readonly envWebhookUrl: string | null;

  constructor(@Optional() @Inject(ConfigService) env?: ConfigService) {
    const rawPath =
      env?.get<string>("NAUGHT_CONFIG_PATH") ??
      process.env["NAUGHT_CONFIG_PATH"];
    this.envCron =
      env?.get<string>("NAUGHT_SCHEDULE_CRON")?.trim() ||
      process.env["NAUGHT_SCHEDULE_CRON"]?.trim() ||
      null;
    this.envWebhookUrl =
      env?.get<string>("NAUGHT_WEBHOOK_URL")?.trim() ||
      process.env["NAUGHT_WEBHOOK_URL"]?.trim() ||
      null;
    this.loaded = loadConfigFromDisk(rawPath);
  }

  /**
   * Returns the configured scope for `axis` when present and enabled, or `null`.
   *
   * @example
   * config.configuredScope('deps'); // { targets: ['pnpm-lock.yaml'], since: null }
   */
  configuredScope(axis: Axis): Scope | null {
    const entry = this.axisEntry(axis);
    if (!entry || !entry.enabled) return null;
    return { targets: entry.targets, since: null };
  }

  /**
   * Returns the active 5-field UTC cron schedule for `axis`, or `null`.
   *
   * @example
   * config.cronFor('deps'); // '0 6 * * *'
   */
  cronFor(axis: Axis): string | null {
    const entry = this.axisEntry(axis);
    if (entry && !entry.enabled) return null;
    return entry?.cron ?? this.envCron;
  }

  /**
   * Returns the positive drift threshold that triggers a notification on `axis`.
   *
   * @example
   * config.thresholdFor('deps'); // 1
   */
  thresholdFor(axis: Axis): number {
    return this.axisEntry(axis)?.driftThreshold ?? 1;
  }

  /**
   * Returns the configured notification webhook URL, preferring `NAUGHT_WEBHOOK_URL`.
   *
   * @example
   * config.webhookUrl(); // 'https://hooks.example.com/naught'
   */
  webhookUrl(): string | null {
    return this.envWebhookUrl ?? this.loaded.notifications.webhookUrl;
  }

  private axisEntry(axis: Axis): AxisScopeConfig | undefined {
    return this.loaded.axes[axis];
  }
}

function loadConfigFromDisk(explicitPath: string | undefined): NaughtConfig {
  if (explicitPath && explicitPath.trim().length > 0) {
    const fullPath = resolve(explicitPath.trim());
    if (!existsSync(fullPath)) {
      throw new Error(
        `NAUGHT_CONFIG_PATH ${JSON.stringify(fullPath)} does not exist; expected a readable naught.config.json file`,
      );
    }
    return parseNaughtConfigText(readFileSync(fullPath, "utf8"), fullPath);
  }
  const defaultPath = resolve(process.cwd(), DEFAULT_CONFIG_FILENAME);
  if (!existsSync(defaultPath)) return EMPTY_NAUGHT_CONFIG;
  return parseNaughtConfigText(readFileSync(defaultPath, "utf8"), defaultPath);
}
