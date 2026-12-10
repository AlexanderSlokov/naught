import { Axis } from "@naught/shared";

export type QueryParamValue = string | string[] | undefined;

/**
 * Parse the `axis` query parameter from a Next.js searchParams record.
 * Falls back to `deps` when the value is missing or not a valid axis.
 *
 * @example
 * parseAxisParam('image'); // 'image'
 */
export function parseAxisParam(raw: QueryParamValue): Axis {
  const value = readFirstParam(raw);
  const parsed = Axis.safeParse(value);
  if (!parsed.success) {
    return Axis.enum.deps;
  }
  return parsed.data;
}

/**
 * Parse the `subject` query parameter as a non-empty subject identifier.
 * Returns `null` when absent or blank.
 *
 * @example
 * parseSubjectParam('pkg:npm/lodash@4.17.20'); // 'pkg:npm/lodash@4.17.20'
 */
export function parseSubjectParam(raw: QueryParamValue): string | null {
  const value = readFirstParam(raw);
  if (value === undefined || value.trim() === "") {
    return null;
  }
  return value;
}

/**
 * Build a shareable relative URL for an axis and optional selected subject.
 *
 * @example
 * selectionHref('deps', 'pkg:npm/lodash@4.17.20');
 */
export function selectionHref(axis: Axis, subject?: string | null): string {
  const params = new URLSearchParams({ axis });
  if (subject !== undefined && subject !== null && subject !== "") {
    params.set("subject", subject);
  }
  return `/?${params.toString()}`;
}

/** Extract the first value when a query parameter repeats in the URL. */
function readFirstParam(raw: QueryParamValue): string | undefined {
  if (Array.isArray(raw)) {
    return raw[0];
  }
  return raw;
}
