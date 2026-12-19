import type { Axis, RunSummary } from "@naught/shared";

export type DriftEventKind = "new_finding" | "threshold_crossed" | "worsened";

export interface DriftNotificationEvent {
  readonly subject: string;
  readonly affectedContainers: readonly string[];
  readonly kind: DriftEventKind;
  readonly previousDrift: number | null;
  readonly currentDrift: number;
}

/**
 * One consolidated notification emitted for a sealed run when at least one
 * subject newly crosses the axis threshold or worsens above it (ARCHITECTURE §7).
 *
 * Coverage always travels with the payload so the operator knows what
 * proportion of the declared scope was observed.
 */
export interface DriftNotification {
  readonly axis: Axis;
  readonly runId: string;
  readonly observedAt: string;
  readonly coverage: RunSummary;
  readonly threshold: number;
  readonly openFindings: number;
  readonly affectedContainerCount: number;
  readonly events: readonly DriftNotificationEvent[];
  readonly decisionRequested: string;
}

export interface NotificationChannel {
  isEnabled(): boolean;
  deliver(notification: DriftNotification): Promise<void>;
}

export const NOTIFICATION_CHANNEL = Symbol("naught.notification-channel");
export const NOTIFICATION_LEDGER = Symbol("naught.notification-ledger");
