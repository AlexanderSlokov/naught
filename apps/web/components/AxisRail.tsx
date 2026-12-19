import Link from "next/link";
import { Icon } from "@blueprintjs/core";
import type { Axis, AxisAvailability } from "@naught/shared";
import { selectionHref } from "@/lib/selection";

/**
 * The software supply chain axes of decay, and the status of each in the lake:
 * `ready` (has computable observations), `empty` (no collector ran yet), or
 * `unavailable` (ran against targets that lack build-time declarations).
 *
 * @example
 * <AxisRail axes={axes} selected="deps" blindSpots={0} />
 */
export function AxisRail({
  axes,
  selected,
  blindSpots,
}: {
  axes: AxisAvailability[];
  selected: Axis;
  blindSpots: number;
}): React.ReactElement {
  return (
    <nav className="naught-rail" aria-label="Axes">
      <p className="naught-label" style={{ padding: "0 16px" }}>
        Axes
      </p>
      {axes.map((entry) => (
        <Link
          key={entry.axis}
          href={selectionHref(entry.axis)}
          aria-current={entry.axis === selected ? "page" : undefined}
          className="naught-rail-link"
          data-active={entry.axis === selected}
          data-empty={entry.state === "empty"}
          data-state={entry.state}
          title={railTitle(entry)}
        >
          <Icon
            icon={railIcon(entry.state)}
            size={10}
            intent={railIntent(entry, selected)}
          />
          <span>{entry.axis}</span>
          {entry.state === "unavailable" && (
            <span
              className="bp6-text-muted naught-mono"
              style={{ marginLeft: "auto", fontSize: 10 }}
            >
              unavailable
            </span>
          )}
        </Link>
      ))}
      <p className="naught-label" style={{ padding: "16px 16px 0" }}>
        Blind spots
        <span className="bp6-text-muted">{blindSpots}</span>
      </p>
    </nav>
  );
}

function railIcon(
  state: AxisAvailability["state"],
): "full-circle" | "ban-circle" | "circle" {
  if (state === "ready") return "full-circle";
  if (state === "unavailable") return "ban-circle";
  return "circle";
}

function railIntent(
  entry: AxisAvailability,
  selected: Axis,
): "primary" | "warning" | "none" {
  if (entry.state === "unavailable") return "warning";
  return entry.axis === selected ? "primary" : "none";
}

function railTitle(entry: AxisAvailability): string {
  if (entry.state === "unavailable") {
    return entry.unavailableReason ?? `${entry.axis} cannot be computed here.`;
  }
  if (entry.state === "empty") {
    return `No collector has run on ${entry.axis} yet.`;
  }
  return `${entry.axis} has observations.`;
}
