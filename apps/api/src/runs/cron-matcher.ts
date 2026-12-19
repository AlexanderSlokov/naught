/**
 * Pure 5-field UTC cron matcher (`minute hour day-of-month month day-of-week`).
 *
 * Owned by Naught so scheduled collection runs under `@nestjs/schedule`
 * intervals without pulling a transitive cron parser directly across pnpm's
 * strict module boundary.
 */

const FIELD_BOUNDS: readonly [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
];

/**
 * Validates a 5-field cron expression (`min hour dom month dow`) at startup.
 *
 * @example
 * validateCronExpression('0 6 * * *');
 */
export function validateCronExpression(expression: string): void {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw invalidCronError(expression);
  }
  for (let i = 0; i < 5; i += 1) {
    const part = parts[i] ?? "";
    const bounds = FIELD_BOUNDS[i] ?? [0, 59];
    parseCronField(part, bounds[0], bounds[1], expression);
  }
}

/**
 * Returns `true` when `utcDate` matches every field of a 5-field UTC cron
 * expression.
 *
 * @example
 * matchesCronUtc('0 6 * * *', new Date('2026-12-19T06:00:12.000Z')); // true
 */
export function matchesCronUtc(expression: string, utcDate: Date): boolean {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw invalidCronError(expression);
  const values = [
    utcDate.getUTCMinutes(),
    utcDate.getUTCHours(),
    utcDate.getUTCDate(),
    utcDate.getUTCMonth() + 1,
    utcDate.getUTCDay(),
  ];
  for (let i = 0; i < 5; i += 1) {
    const bounds = FIELD_BOUNDS[i] ?? [0, 59];
    const allowed = parseCronField(
      parts[i] ?? "",
      bounds[0],
      bounds[1],
      expression,
    );
    if (!allowed.has(values[i] ?? -1)) return false;
  }
  return true;
}

/** Formats a UTC date down to its minute key (`YYYY-MM-DDTHH:MM`). */
export function utcMinuteKey(utcDate: Date): string {
  return utcDate.toISOString().slice(0, 16);
}

function parseCronField(
  token: string,
  min: number,
  max: number,
  fullExpr: string,
): Set<number> {
  const allowed = new Set<number>();
  for (const segment of token.split(",")) {
    addSegmentValues(segment, min, max, fullExpr, allowed);
  }
  return allowed;
}

function addSegmentValues(
  segment: string,
  min: number,
  max: number,
  fullExpr: string,
  allowed: Set<number>,
): void {
  const [rangePart = "", stepPart] = segment.split("/");
  const step =
    stepPart === undefined ? 1 : parsePositiveInt(stepPart, fullExpr);
  const [start, end] = parseRangeBounds(rangePart, min, max, fullExpr);
  for (let v = start; v <= end; v += step) {
    allowed.add(v === 7 && max === 6 ? 0 : v);
  }
}

function parseRangeBounds(
  rangePart: string,
  min: number,
  max: number,
  fullExpr: string,
): [number, number] {
  if (rangePart === "*") return [min, max];
  const upperLimit = max === 6 ? 7 : max;
  if (!rangePart.includes("-")) {
    const single = parseBoundedInt(rangePart, min, upperLimit, fullExpr);
    return [single, single];
  }
  const [loRaw = "", hiRaw = ""] = rangePart.split("-");
  const lo = parseBoundedInt(loRaw, min, upperLimit, fullExpr);
  const hi = parseBoundedInt(hiRaw, min, upperLimit, fullExpr);
  if (lo > hi) throw invalidCronError(fullExpr);
  return [lo, hi];
}

function parseBoundedInt(
  raw: string,
  min: number,
  max: number,
  fullExpr: string,
): number {
  if (!/^\d+$/.test(raw)) throw invalidCronError(fullExpr);
  const num = Number(raw);
  if (num < min || num > max) throw invalidCronError(fullExpr);
  return num;
}

function parsePositiveInt(raw: string, fullExpr: string): number {
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) throw invalidCronError(fullExpr);
  return Number(raw);
}

function invalidCronError(expression: string): Error {
  return new Error(
    `Invalid cron expression ${JSON.stringify(expression)}; expected 5 UTC fields: "minute hour day-of-month month day-of-week"`,
  );
}
