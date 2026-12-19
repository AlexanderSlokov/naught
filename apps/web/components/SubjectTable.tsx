"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { HotkeysProvider } from "@blueprintjs/core";
import {
  Cell,
  Column,
  Regions,
  RenderMode,
  SelectionModes,
  Table2,
  type CellProps,
  type Region,
} from "@blueprintjs/table";
import type { AssessmentRow, SubjectRow } from "@naught/shared";
import { driftClass } from "@/components/drift";
import { gradeOf, subjectKey } from "@/lib/dossier";

const DRIFT_COL_WIDTH = 72;
const BASIS_COL_WIDTH = 100;
const OBSERVED_COL_WIDTH = 188;
const FIXED_COLS_TOTAL = DRIFT_COL_WIDTH + BASIS_COL_WIDTH + OBSERVED_COL_WIDTH;

export interface SubjectTableProps {
  subjects: SubjectRow[];
  assessments: ReadonlyMap<string, AssessmentRow>;
  selected: string | null;
  onSelect: (subject: string) => void;
}

/**
 * Virtualized object table powered by `@blueprintjs/table` (`Table2`), with
 * row selection and cell clipboard copy (`Ctrl+C` / `Cmd+C`).
 *
 * @example
 * <SubjectTable subjects={rows} assessments={index} selected={null} onSelect={setSelected} />
 */
export function SubjectTable({
  subjects,
  assessments,
  selected,
  onSelect,
}: SubjectTableProps): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const hostWidth = useHostWidth(hostRef);
  const columnWidths = useMemo(
    () => [
      Math.max(260, hostWidth - FIXED_COLS_TOTAL - 4),
      DRIFT_COL_WIDTH,
      BASIS_COL_WIDTH,
      OBSERVED_COL_WIDTH,
    ],
    [hostWidth],
  );
  const selectedIndex = useMemo(
    () => subjects.findIndex((r) => r.subject === selected),
    [subjects, selected],
  );
  const selectedRegions = useMemo<Region[]>(
    () => (selectedIndex >= 0 ? [Regions.row(selectedIndex)] : []),
    [selectedIndex],
  );

  return (
    <HotkeysProvider>
      <div ref={hostRef} className="naught-table-host">
        <Table2
          numRows={subjects.length}
          rowHeights={subjects.map(() => 28)}
          columnWidths={columnWidths}
          enableRowHeader={false}
          enableRowResizing={false}
          enableFocusedCell
          renderMode={RenderMode.NONE}
          selectionModes={SelectionModes.ROWS_AND_CELLS}
          selectedRegions={selectedRegions}
          onSelection={(regions) =>
            selectFromRegions(regions, subjects, onSelect)
          }
          getCellClipboardData={(row, col) =>
            clipboardTextOf(subjects[row], assessments, col)
          }
        >
          <Column
            name="Subject"
            cellRenderer={(rowIndex) =>
              renderSubjectCell(
                subjects[rowIndex],
                selectedIndex === rowIndex,
                onSelect,
              )
            }
          />
          <Column
            name="Drift"
            cellRenderer={(rowIndex) =>
              renderDriftCell(
                subjects[rowIndex],
                selectedIndex === rowIndex,
                onSelect,
              )
            }
          />
          <Column
            name="Basis"
            cellRenderer={(rowIndex) =>
              renderBasisCell(
                subjects[rowIndex],
                assessments,
                selectedIndex === rowIndex,
                onSelect,
              )
            }
          />
          <Column
            name="Observed"
            cellRenderer={(rowIndex) =>
              renderObservedCell(
                subjects[rowIndex],
                selectedIndex === rowIndex,
                onSelect,
              )
            }
          />
        </Table2>
      </div>
    </HotkeysProvider>
  );
}

function useHostWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState<number>(760);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = (): void => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function selectFromRegions(
  regions: readonly Region[],
  subjects: readonly SubjectRow[],
  onSelect: (subject: string) => void,
): void {
  const first = regions[regions.length - 1];
  const rowIndex = first?.rows?.[0];
  if (rowIndex === undefined) return;
  const row = subjects[rowIndex];
  if (row) onSelect(row.subject);
}

function renderSubjectCell(
  row: SubjectRow | undefined,
  isSelected: boolean,
  onSelect: (subject: string) => void,
): React.ReactElement<CellProps> {
  const text = row?.subject ?? "";
  return (
    <Cell className="naught-mono" tooltip={text} truncated interactive>
      <span
        data-selected={isSelected}
        onClick={() => row && onSelect(row.subject)}
      >
        {text}
      </span>
    </Cell>
  );
}

function renderDriftCell(
  row: SubjectRow | undefined,
  isSelected: boolean,
  onSelect: (subject: string) => void,
): React.ReactElement<CellProps> {
  const drift = row?.drift ?? null;
  return (
    <Cell className={`naught-mono ${driftClass(drift)}`} interactive>
      <span
        data-selected={isSelected}
        onClick={() => row && onSelect(row.subject)}
      >
        {drift ?? "—"}
      </span>
    </Cell>
  );
}

function renderBasisCell(
  row: SubjectRow | undefined,
  assessments: ReadonlyMap<string, AssessmentRow>,
  isSelected: boolean,
  onSelect: (subject: string) => void,
): React.ReactElement<CellProps> {
  const assessment = row
    ? assessments.get(subjectKey(row.subject, row.container))
    : undefined;
  const { label, attention, title } = basisDisplayOf(assessment);
  const cls = attention ? "naught-basis--attention" : "naught-basis";
  const tipProps = title !== undefined ? { tooltip: title } : {};
  return (
    <Cell className={`naught-mono ${cls}`} {...tipProps} interactive>
      <span
        data-selected={isSelected}
        onClick={() => row && onSelect(row.subject)}
      >
        {label}
      </span>
    </Cell>
  );
}

function renderObservedCell(
  row: SubjectRow | undefined,
  isSelected: boolean,
  onSelect: (subject: string) => void,
): React.ReactElement<CellProps> {
  const text = row?.observed ?? "unknown";
  const tipProps =
    row?.observed !== null && row?.observed !== undefined
      ? { tooltip: row.observed }
      : {};
  return (
    <Cell
      className="naught-mono bp6-text-muted"
      {...tipProps}
      truncated
      interactive
    >
      <span
        data-selected={isSelected}
        onClick={() => row && onSelect(row.subject)}
      >
        {text}
      </span>
    </Cell>
  );
}

function basisDisplayOf(assessment: AssessmentRow | undefined): {
  label: string;
  attention: boolean;
  title?: string;
} {
  if (assessment === undefined) {
    return { label: "unassessed", attention: true };
  }
  if (assessment.state !== "established") {
    return {
      label: assessment.state.replace("_", " "),
      attention: true,
      title: `grade ${gradeOf(assessment) ?? "none"}`,
    };
  }
  return { label: gradeOf(assessment) ?? "none", attention: false };
}

function clipboardTextOf(
  row: SubjectRow | undefined,
  assessments: ReadonlyMap<string, AssessmentRow>,
  col: number,
): string {
  if (!row) return "";
  if (col === 0) return row.subject;
  if (col === 1) return row.drift === null ? "—" : String(row.drift);
  if (col === 2) {
    return basisDisplayOf(
      assessments.get(subjectKey(row.subject, row.container)),
    ).label;
  }
  return row.observed ?? "unknown";
}
