// noinspection SqlNoDataSourceInspection,SqlResolve
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Axis, RunSummary } from "@naught/shared";
import { NaughtConfigService } from "../config/naught-config.service.js";
import { isoSql, withEvidence } from "../lake/evidence-views.js";
import { LakeService } from "../lake/lake.service.js";
import type { NotificationLedger } from "./notification-ledger.js";
import {
  NOTIFICATION_CHANNEL,
  NOTIFICATION_LEDGER,
  type DriftEventKind,
  type DriftNotification,
  type DriftNotificationEvent,
  type NotificationChannel,
} from "./notification.types.js";

interface SubjectComparisonRow {
  readonly subject: string;
  readonly currentDrift: number;
  readonly previousDrift: number | null;
  readonly containers: readonly string[];
  readonly observedAt: string;
}

/**
 * Evaluates a newly sealed run against the previous run, configured threshold,
 * and notification ledger, firing at most one webhook notification per run
 * with explicit coverage attached (ARCHITECTURE §7).
 */
@Injectable()
export class NotificationEvaluator {
  private readonly log = new Logger(NotificationEvaluator.name);

  constructor(
    @Inject(LakeService) private readonly lake: LakeService,
    @Inject(NaughtConfigService) private readonly config: NaughtConfigService,
    @Inject(NOTIFICATION_LEDGER) private readonly ledger: NotificationLedger,
    @Inject(NOTIFICATION_CHANNEL) private readonly channel: NotificationChannel,
  ) {}

  /**
   * Evaluates the latest run on `axis` and sends one consolidated notification
   * if any subject newly crossed or worsened above the threshold.
   *
   * @example
   * await evaluator.notifyForRun('deps', runId, { observed: 325, expected: 325, coverage: 1 });
   */
  async notifyForRun(
    axis: Axis,
    runId: string,
    coverage: RunSummary,
  ): Promise<DriftNotification | null> {
    if (!this.channel.isEnabled()) return null;
    if (!(await this.lake.hasFiles(axis))) return null;

    const threshold = this.config.thresholdFor(axis);
    const rows = await this.readSubjectComparisons(axis);
    const priorLedger = await this.ledger.readAxisState(axis);
    const nextLedger = new Map<string, number>();
    const events = selectNotifiableEvents(
      rows,
      threshold,
      priorLedger,
      nextLedger,
    );

    if (events.length === 0) {
      await this.ledger.writeAxisState(axis, nextLedger);
      return null;
    }

    const notification = buildNotification(
      axis,
      runId,
      coverage,
      threshold,
      rows,
      events,
    );
    await this.channel.deliver(notification);
    await this.ledger.writeAxisState(axis, nextLedger);
    this.log.log(
      JSON.stringify({
        event: "drift_notification_sent",
        axis,
        runId,
        events: events.length,
        coverage: coverage.coverage,
      }),
    );
    return notification;
  }

  private async readSubjectComparisons(
    axis: Axis,
  ): Promise<SubjectComparisonRow[]> {
    const db = await this.lake.query();
    const sql = comparisonSql(this.lake.globFor(axis));
    const result = await db.runAndReadAll(sql);
    return result.getRows().map(parseComparisonRow);
  }
}

function selectNotifiableEvents(
  rows: readonly SubjectComparisonRow[],
  threshold: number,
  priorLedger: ReadonlyMap<string, number>,
  nextLedger: Map<string, number>,
): DriftNotificationEvent[] {
  const events: DriftNotificationEvent[] = [];
  for (const row of rows) {
    if (row.currentDrift < threshold) continue;
    const lastNotified = priorLedger.get(row.subject);
    if (lastNotified !== undefined && row.currentDrift <= lastNotified) {
      nextLedger.set(row.subject, lastNotified);
      continue;
    }
    nextLedger.set(row.subject, row.currentDrift);
    events.push({
      subject: row.subject,
      affectedContainers: row.containers,
      kind: classifyDriftEvent(row.previousDrift, threshold),
      previousDrift: row.previousDrift,
      currentDrift: row.currentDrift,
    });
  }
  return events;
}

function classifyDriftEvent(
  previousDrift: number | null,
  threshold: number,
): DriftEventKind {
  if (previousDrift === null || previousDrift === 0) return "new_finding";
  if (previousDrift < threshold) return "threshold_crossed";
  return "worsened";
}

function buildNotification(
  axis: Axis,
  runId: string,
  coverage: RunSummary,
  threshold: number,
  rows: readonly SubjectComparisonRow[],
  events: readonly DriftNotificationEvent[],
): DriftNotification {
  const openFindings = rows.filter((r) => r.currentDrift > 0).length;
  const containers = new Set<string>();
  for (const ev of events) {
    for (const c of ev.affectedContainers) containers.add(c);
  }
  const observedAt = rows[0]?.observedAt ?? new Date().toISOString();
  return {
    axis,
    runId,
    observedAt,
    coverage,
    threshold,
    openFindings,
    affectedContainerCount: containers.size,
    events,
    decisionRequested: decisionSentence(axis, events.length, containers.size),
  };
}

function decisionSentence(
  axis: Axis,
  subjectCount: number,
  containerCount: number,
): string {
  const scopePhrase =
    containerCount > 0 ? ` across ${containerCount} target(s)` : "";
  if (axis === "image") {
    return `Review ${subjectCount} moved base image tag(s)${scopePhrase} and decide whether to rebuild against the current digest.`;
  }
  return `Review ${subjectCount} dependency subject(s)${scopePhrase} that crossed the advisory threshold and decide whether to update or accept the risk.`;
}

function comparisonSql(glob: string): string {
  return `${withEvidence(glob)},
    cur AS (
      SELECT
        subject,
        max(drift) AS currentDrift,
        coalesce(
          list_sort(list(DISTINCT container) FILTER (WHERE container IS NOT NULL)),
          []::VARCHAR[]
        ) AS containers,
        ${isoSql("max(observedAt)")} AS observedAt
      FROM subject_drift
      WHERE runId = (SELECT runId FROM latest_run) AND drift IS NOT NULL
      GROUP BY subject
    ),
    prev AS (
      SELECT subject, max(drift) AS previousDrift
      FROM subject_drift
      WHERE runId = (SELECT runId FROM previous_run) AND drift IS NOT NULL
      GROUP BY subject
    )
    SELECT
      cur.subject,
      cur.currentDrift,
      prev.previousDrift,
      CAST(to_json(cur.containers) AS VARCHAR),
      cur.observedAt
    FROM cur
    LEFT JOIN prev ON prev.subject = cur.subject
    ORDER BY cur.currentDrift DESC, cur.subject`;
}

function parseComparisonRow(row: readonly unknown[]): SubjectComparisonRow {
  const rawContainers = row[3] ? (JSON.parse(String(row[3])) as unknown) : [];
  const containers = Array.isArray(rawContainers)
    ? rawContainers.map(String)
    : [];
  return {
    subject: String(row[0]),
    currentDrift: Number(row[1]),
    previousDrift:
      row[2] === null || row[2] === undefined ? null : Number(row[2]),
    containers,
    observedAt: String(row[4]),
  };
}
