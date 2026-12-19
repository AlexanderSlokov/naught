import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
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
  private readonly configDir: string;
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
    const configPath = configPathFrom(rawPath);
    this.configDir = dirname(configPath);
    this.loaded = loadConfigFromDisk(configPath, Boolean(rawPath?.trim()));
  }

  /**
   * Returns the configured scope for `axis` when present and enabled, or `null`.
   *
   * A relative file target is relative to the config file. The API process does
   * not always start in that directory: `make dev` starts it in `apps/api`.
   *
   * @example
   * config.configuredScope('deps'); // { targets: ['/app/pnpm-lock.yaml'], since: null }
   */
  configuredScope(axis: Axis): Scope | null {
    const entry = this.axisEntry(axis);
    if (!entry || !entry.enabled) return null;
    const targets = entry.targets.map((target) =>
      isFileTarget(axis, target) ? resolve(this.configDir, target) : target,
    );
    return { targets, since: null };
  }

  /**
   * Returns `true` when the config file turns `axis` off.
   *
   * @example
   * config.isDisabled('image'); // true for { "enabled": false }
   */
  isDisabled(axis: Axis): boolean {
    return this.axisEntry(axis)?.enabled === false;
  }

  /**
   * Returns the active 5-field UTC cron schedule for `axis`, or `null`.
   * `NAUGHT_SCHEDULE_CRON` overrides the file for each axis that is not off.
   *
   * @example
   * config.cronFor('deps'); // '0 6 * * *'
   */
  cronFor(axis: Axis): string | null {
    if (this.isDisabled(axis)) return null;
    return this.envCron ?? this.axisEntry(axis)?.cron ?? null;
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

function configPathFrom(explicitPath: string | undefined): string {
  return resolve(explicitPath?.trim() || DEFAULT_CONFIG_FILENAME);
}

/** An `image` target is a registry reference unless it names a descriptor file. */
function isFileTarget(axis: Axis, target: string): boolean {
  return axis === "deps" || target.endsWith(".image.json");
}

function loadConfigFromDisk(path: string, isExplicit: boolean): NaughtConfig {
  if (existsSync(path)) {
    return parseNaughtConfigText(readFileSync(path, "utf8"), path);
  }
  if (!isExplicit) return EMPTY_NAUGHT_CONFIG;
  throw new Error(
    `NAUGHT_CONFIG_PATH ${JSON.stringify(path)} does not exist; expected a readable naught.config.json file`,
  );
}
