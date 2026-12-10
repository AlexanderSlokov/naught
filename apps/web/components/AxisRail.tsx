import Link from "next/link";
import { Icon } from "@blueprintjs/core";
import type { Axis, AxisAvailability } from "@naught/shared";
import { selectionHref } from "@/lib/selection";

/**
 * The five axes of decay, and which of them the lake actually holds data for.
 *
 * An axis with no data is shown and selectable, not hidden. Hiding it would
 * make the interface claim a completeness Naught does not have; selecting it
 * states clearly that no collector ran on that axis yet.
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
      {axes.map(({ axis, hasData }) => (
        <Link
          key={axis}
          href={selectionHref(axis)}
          aria-current={axis === selected ? "page" : undefined}
          className="naught-rail-link"
          data-active={axis === selected}
          data-empty={!hasData}
        >
          <Icon
            icon={hasData ? "full-circle" : "circle"}
            size={10}
            intent={axis === selected ? "primary" : "none"}
          />
          {axis}
        </Link>
      ))}
      <p className="naught-label" style={{ padding: "16px 16px 0" }}>
        Blind spots
        <span className="bp6-text-muted">{blindSpots}</span>
      </p>
    </nav>
  );
}
