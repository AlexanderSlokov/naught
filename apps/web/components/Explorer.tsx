"use client";

import { useMemo, useState } from "react";
import { NonIdealState } from "@blueprintjs/core";
import type {
  AssessmentRow,
  Axis,
  AxisAvailability,
  BlindSpotRow,
  DeltaView,
  LatestRun,
  ProjectRef,
  SubjectRow,
} from "@naught/shared";
import { AxisRail } from "@/components/AxisRail";
import { BlindSpots } from "@/components/BlindSpots";
import { DeltaStrip } from "@/components/DeltaStrip";
import { Header } from "@/components/Header";
import { SubjectPanel } from "@/components/SubjectPanel";
import { SubjectTable } from "@/components/SubjectTable";
import { assessmentIndex, subjectKey } from "@/lib/dossier";
import { freshnessOf } from "@/lib/freshness";
import { selectionHref } from "@/lib/selection";

export interface ExplorerProps {
  axis: Axis;
  initialSubject: string | null;
  axes: AxisAvailability[];
  project: ProjectRef | null;
  run: LatestRun | null;
  subjects: SubjectRow[];
  assessments: AssessmentRow[];
  blindSpots: BlindSpotRow[];
  delta: DeltaView;
}

/**
 * The shell. Everything it renders was fetched on the server; the only state
 * that lives here is which object is selected, synced to the URL so a view
 * can be copied and shared.
 *
 * @example
 * <Explorer key={view.axis} {...view} />
 */
export function Explorer(props: ExplorerProps): React.ReactElement {
  const [selected, setSelected] = useState<string | null>(props.initialSubject);
  const assessments = useMemo(
    () => assessmentIndex(props.assessments),
    [props.assessments],
  );
  const freshness = useMemo(
    () => freshnessOf(props.assessments),
    [props.assessments],
  );
  const subject = findSelectedSubject(props.subjects, selected);
  const assessment = findSubjectAssessment(subject, assessments);
  const axisEntry = props.axes.find((a) => a.axis === props.axis);
  const handleSelect = (next: string): void => {
    setSelected(next);
    syncSelectionUrl(props.axis, next);
  };

  return (
    <div className="naught-shell">
      <Header
        axis={props.axis}
        project={props.project}
        run={props.run}
        freshness={freshness}
      />
      <AxisRail
        axes={props.axes}
        selected={props.axis}
        blindSpots={props.blindSpots.length}
      />
      <div className="naught-table">
        {axisEntry?.state === "unavailable" ? (
          <UnavailableAxisState entry={axisEntry} />
        ) : props.run === null ? (
          <EmptyAxisState axis={props.axis} />
        ) : (
          <SubjectTable
            subjects={props.subjects}
            assessments={assessments}
            selected={selected}
            onSelect={handleSelect}
          />
        )}
      </div>
      <aside className="naught-panel">
        <SubjectPanel
          axis={props.axis}
          subject={subject}
          assessment={assessment}
        />
      </aside>
      <div className="naught-strip">
        <DeltaStrip delta={props.delta} freshness={freshness} />
        <BlindSpots blindSpots={props.blindSpots} hasRun={props.run !== null} />
      </div>
    </div>
  );
}

/** Shown when no collector has run on the selected axis yet. */
function EmptyAxisState({ axis }: { axis: Axis }): React.ReactElement {
  return (
    <NonIdealState
      icon="eye-off"
      title={`No data for ${axis}`}
      description="No collector ran on this axis. Naught has no observations for it. Press Collect or configure targets in naught.config.json. This state does not mean the axis is clean."
      layout="vertical"
    />
  );
}

/**
 * Shown when a collector ran and none of the targets in scope carried the
 * build-time declarations required to compute the axis (ADR 0004).
 */
function UnavailableAxisState({
  entry,
}: {
  entry: AxisAvailability;
}): React.ReactElement {
  const reason =
    entry.unavailableReason ??
    `Targets in scope lack the inputs required to compute ${entry.axis}.`;
  return (
    <NonIdealState
      icon="ban-circle"
      title={`${entry.axis} is unavailable for these targets`}
      description={
        <div style={{ maxWidth: 460, textAlign: "left" }}>
          <p style={{ margin: "0 0 8px" }}>{reason}</p>
          {entry.missingSources.length > 0 && (
            <>
              <p style={{ margin: "0 0 4px" }}>
                Provide at least one of these build-time sources:
              </p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {entry.missingSources.map((src) => (
                  <li key={src}>{src}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      }
      layout="vertical"
    />
  );
}

function findSelectedSubject(
  subjects: SubjectRow[],
  selected: string | null,
): SubjectRow | null {
  if (selected === null) {
    return null;
  }
  return subjects.find((row) => row.subject === selected) ?? null;
}

function findSubjectAssessment(
  subject: SubjectRow | null,
  assessments: ReadonlyMap<string, AssessmentRow>,
): AssessmentRow | null {
  if (subject === null) {
    return null;
  }
  return (
    assessments.get(subjectKey(subject.subject, subject.container)) ?? null
  );
}

/** Update the browser URL without triggering a full server re-fetch per click. */
function syncSelectionUrl(axis: Axis, subject: string): void {
  const nextUrl = selectionHref(axis, subject);
  window.history.replaceState(null, "", nextUrl);
}
