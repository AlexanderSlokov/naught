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
export function selectionHref(
  axis: Axis,
  subject?: string | null,
  container?: string | null,
): string {
  const params = new URLSearchParams({ axis });
  if (subject) {
    params.set("subject", subject);
    if (container) params.set("container", container);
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

/** The table row an operator selected. */
export interface RowSelection {
  subject: string;
  /** Null when a link names no container. Then the first matching row wins. */
  container: string | null;
}

/**
 * The index of the selected row, or -1.
 *
 * A subject does not identify a row on its own. Two images built on one base
 * tag are two rows with one subject.
 *
 * @example
 * selectedRowIndex(rows, { subject: 'pkg:npm/ms@2.1.3', container: null }); // 4
 */
export function selectedRowIndex(
  rows: readonly RowSelection[],
  selected: RowSelection | null,
): number {
  if (selected === null) return -1;
  return rows.findIndex(
    (row) =>
      row.subject === selected.subject &&
      (selected.container === null || row.container === selected.container),
  );
}
