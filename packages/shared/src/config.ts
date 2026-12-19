import { z } from "zod";

/**
 * Every object here is strict. A misspelled key such as `webhookURL` must stop
 * the API, because an ignored key looks like a working configuration.
 */

/**
 * Declarative operator configuration for enabled axes, target scopes, cron
 * schedules, and notification thresholds (ARCHITECTURE §8).
 *
 * Parsed with JSON + Zod so Naught adds zero third-party YAML parser
 * dependencies to its supply chain.
 */
export const AxisScopeConfig = z.strictObject({
  enabled: z.boolean().default(true),
  targets: z.array(z.string().min(1)).min(1),
  cron: z.string().min(1).nullable().default(null),
  driftThreshold: z.number().positive().default(1),
});
export type AxisScopeConfig = z.infer<typeof AxisScopeConfig>;

export const NotificationEndpointConfig = z.strictObject({
  webhookUrl: z.url().nullable().default(null),
});
export type NotificationEndpointConfig = z.infer<
  typeof NotificationEndpointConfig
>;

export const NaughtConfig = z.strictObject({
  version: z.literal(1),
  axes: z
    .strictObject({
      deps: AxisScopeConfig.optional(),
      image: AxisScopeConfig.optional(),
    })
    .default({}),
  notifications: NotificationEndpointConfig.default({ webhookUrl: null }),
});
export type NaughtConfig = z.infer<typeof NaughtConfig>;
export type NaughtConfigInput = z.input<typeof NaughtConfig>;

/** Empty default configuration when no `naught.config.json` file is present. */
export const EMPTY_NAUGHT_CONFIG: NaughtConfig = {
  version: 1,
  axes: {},
  notifications: { webhookUrl: null },
};

/**
 * Parses raw JSON text into a validated `NaughtConfig`.
 *
 * Includes the invalid input or field path and expected shape in every error.
 *
 * @example
 * parseNaughtConfigText('{"version":1,"axes":{"deps":{"targets":["pnpm-lock.yaml"]}}}', 'naught.config.json');
 */
export function parseNaughtConfigText(
  rawText: string,
  sourcePath: string,
): NaughtConfig {
  const rawObject = parseRawJson(rawText, sourcePath);
  const parsed = NaughtConfig.safeParse(rawObject);
  if (parsed.success) return parsed.data;
  const detail = parsed.error.issues
    .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
    .join("; ");
  throw new Error(
    `Invalid NaughtConfig in ${sourcePath} (${detail}); expected { version: 1, axes?: { deps?, image? }, notifications?: { webhookUrl? } }`,
  );
}

function parseRawJson(rawText: string, sourcePath: string): unknown {
  try {
    return JSON.parse(rawText);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Cannot parse JSON in ${sourcePath} (${reason}); expected valid UTF-8 JSON matching NaughtConfig v1`,
    );
  }
}
