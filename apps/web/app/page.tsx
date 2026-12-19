import type { Axis } from "@naught/shared";
import { Explorer, type ExplorerProps } from "@/components/Explorer";
import {
  fetchAssessments,
  fetchAxes,
  fetchBlindSpots,
  fetchDelta,
  fetchLatestRun,
  fetchProjects,
  fetchSubjects,
} from "@/lib/api";
import {
  parseAxisParam,
  parseSubjectParam,
  type QueryParamValue,
  type RowSelection,
} from "@/lib/selection";

/**
 * Rendered per request, never at build time. A page prerendered during
 * `next build` would bake in whatever the lake said in the build container —
 * which is nothing — and serve it as the present state.
 */
export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, QueryParamValue>>;
}): Promise<React.ReactElement> {
  const params = await searchParams;
  const axis = parseAxisParam(params.axis);
  const subject = parseSubjectParam(params.subject);
  const container = parseSubjectParam(params.container);
  const initialSelection = subject === null ? null : { subject, container };
  let view: ExplorerProps;
  try {
    view = await load(axis, initialSelection);
  } catch (err) {
    return <Unreachable error={err} />;
  }
  return <Explorer key={view.axis} {...view} />;
}

async function load(
  axis: Axis,
  initialSelection: RowSelection | null,
): Promise<ExplorerProps> {
  const [axes, projects, run, subjects, assessments, blindSpots, delta] =
    await Promise.all([
      fetchAxes(),
      fetchProjects(axis),
      fetchLatestRun(axis),
      fetchSubjects(axis),
      fetchAssessments(axis),
      fetchBlindSpots(axis),
      fetchDelta(axis),
    ]);
  return {
    axis,
    initialSelection,
    axes,
    project: projects[0] ?? null,
    run,
    subjects,
    assessments,
    blindSpots,
    delta,
  };
}

/**
 * An observatory that cannot reach its own data says so in the same words it
 * would use about anything else it cannot see. A blank page here would be
 * indistinguishable from a clean bill of health.
 */
function Unreachable({ error }: { error: unknown }): React.ReactElement {
  const detail = error instanceof Error ? error.message : String(error);
  return (
    <main style={{ padding: 32, fontFamily: "var(--naught-mono)" }}>
      <h1 style={{ fontSize: 18 }}>Naught cannot see its own lake.</h1>
      <p style={{ color: "var(--naught-muted)", fontSize: 13 }}>{detail}</p>
      <p style={{ color: "var(--naught-muted)", fontSize: 13 }}>
        This is a blind spot, not an all-clear. Start the API with{" "}
        <code>make api</code>, or point <code>NAUGHT_API_URL</code> at one that
        is running.
      </p>
    </main>
  );
}
