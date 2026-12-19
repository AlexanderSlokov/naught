// noinspection SqlNoDataSourceInspection,SqlResolve
// The SQL below runs against an in-memory DuckDB pointed at Parquet files.
// There is no datasource to configure, by design.
import { isoSql, withEvidence } from "./evidence-views.js";

/** The rule set below. Bumped whenever a state is decided differently. */
export const ASSESSMENT_RULE_VERSION = "assess-v1";

/**
 * One assessment per subject in the latest run (`known_advisories` on `deps`,
 * `base_image_drift` on `image`), rendered as JSON strings.
 *
 * Rule `assess-v1`, in order:
 * - `conflicting` — contradicting claims exist for the same subject.
 * - `not_assessable` — nothing seen for the factor, and something unseen.
 * - `missing` — nothing answered for a declared subject.
 * - `stale` — seen, but the oldest supporting row is past `staleAfter`.
 * - `established` — otherwise.
 *
 * @example
 * await db.runAndReadAll(assessmentsSql(glob, new Date().toISOString()));
 */
export function assessmentsSql(glob: string, asOf: string): string {
  const iso = checkedIso(asOf);
  const at = `TIMESTAMP '${iso.replace("T", " ").replace("Z", "")}'`;
  return `${withEvidence(glob)},
    ${latestRowsViews()},
    judged_deps AS (${judgedDepsSelect(at)}),
    judged_images AS (${judgedImagesSelect(at)}),
    combined_json AS (
      ${advisoryJsonSelect(at, iso)}
      UNION ALL
      ${baseImageJsonSelect(at, iso)}
    )
    SELECT json_row FROM combined_json ORDER BY subject, container`;
}

/** The latest run's rows, summarised per subject. */
function latestRowsViews(): string {
  const seen = `observationKind <> 'not_assessable'`;
  const ids = (where: string): string =>
    `coalesce(list(evidenceId ORDER BY evidenceId) FILTER (WHERE ${where}), []::VARCHAR[])`;
  return `
    latest AS (SELECT * FROM evidence WHERE runId = (SELECT runId FROM latest_run)),
    advisory AS (SELECT * FROM latest WHERE claimType = 'advisory'),
    origins AS (
      SELECT subject, container, max(n) AS origins FROM (
        SELECT subject, container, observationKind, claimValue->>'vuln',
               count(DISTINCT originSourceId) AS n
        FROM advisory WHERE ${seen} GROUP BY ALL
      ) GROUP BY ALL
    ),
    per_subject AS (
      SELECT subject, container,
        count(*) FILTER (WHERE claimType = 'advisory' AND observationKind = 'observed') AS listed,
        count(*) FILTER (WHERE claimType = 'advisory' AND observationKind = 'absent_in_scope') AS absent,
        count(*) FILTER (WHERE observationKind = 'not_assessable') AS unseen,
        ${ids(`claimType = 'advisory' AND observationKind = 'observed'`)} AS listedIds,
        ${ids(`claimType = 'advisory' AND observationKind = 'absent_in_scope'`)} AS absentIds,
        ${ids(`observationKind = 'not_assessable'`)} AS unseenIds,
        coalesce(list_sort(list(claimValue->>'vuln')
          FILTER (WHERE claimType = 'advisory' AND observationKind = 'observed')), []::VARCHAR[]) AS advisories,
        coalesce(list_sort(list(DISTINCT sourceId)
          FILTER (WHERE claimType = 'advisory')), []::VARCHAR[]) AS sources,
        min(reliability) FILTER (WHERE claimType = 'advisory' AND ${seen}) AS bestReliability,
        min(credibility) FILTER (WHERE claimType = 'advisory' AND ${seen}) AS credibility,
        min(staleAfter) FILTER (WHERE claimType = 'advisory' AND ${seen}) AS staleAfter,
        max(observedAt) AS observedAt
      FROM latest WHERE subjectKind IN ('package_version', 'lockfile_key')
      GROUP BY subject, container
    ),
    per_image_subject AS (
      SELECT subject, container,
        max(claimValue->>'declared') FILTER (WHERE claimType = 'base_image' AND ${seen}) AS declaredDigest,
        min(claimValue->>'observed') FILTER (WHERE claimType = 'tag_digest' AND observationKind = 'observed') AS observedDigest,
        count(DISTINCT claimValue->>'observed') FILTER (WHERE claimType = 'tag_digest' AND observationKind = 'observed') AS distinctObserved,
        count(*) FILTER (WHERE claimType = 'tag_digest' AND observationKind = 'observed') AS tagSeen,
        count(*) FILTER (WHERE observationKind = 'not_assessable') AS unseen,
        ${ids(`${seen}`)} AS seenIds,
        ${ids(`claimType = 'tag_digest' AND observationKind = 'observed'`)} AS tagIds,
        ${ids(`observationKind = 'not_assessable'`)} AS unseenIds,
        coalesce(list_sort(list(DISTINCT sourceId)), []::VARCHAR[]) AS sources,
        max(reliability) FILTER (WHERE ${seen}) AS limitingReliability,
        max(credibility) FILTER (WHERE ${seen}) AS limitingCredibility,
        min(staleAfter) FILTER (WHERE ${seen}) AS staleAfter,
        max(observedAt) AS observedAt
      FROM latest WHERE subjectKind = 'base_image_tag'
      GROUP BY subject, container
    )`;
}

/** Applies `assess-v1` to each `deps` subject. */
function judgedDepsSelect(at: string): string {
  return `
    SELECT p.subject, p.container, p.listed, p.advisories, p.sources, p.bestReliability,
      p.observedAt, p.staleAfter,
      CASE
        WHEN p.listed > 0 AND p.absent > 0 THEN 'conflicting'
        WHEN p.listed + p.absent = 0 AND p.unseen > 0 THEN 'not_assessable'
        WHEN p.listed + p.absent = 0 THEN 'missing'
        WHEN p.staleAfter < ${at} THEN 'stale'
        ELSE 'established'
      END AS state,
      CASE
        WHEN p.listed + p.absent = 0 THEN p.unseenIds
        WHEN p.listed > 0 THEN p.listedIds
        ELSE p.absentIds
      END AS supportingIds,
      CASE WHEN p.listed > 0 AND p.absent > 0 THEN p.absentIds ELSE []::VARCHAR[] END
        AS conflictingIds,
      CASE WHEN coalesce(o.origins, 0) >= 2 THEN 1 ELSE p.credibility END AS bestCredibility
    FROM per_subject p
    LEFT JOIN origins o
      ON o.subject = p.subject AND o.container IS NOT DISTINCT FROM p.container`;
}

/** Applies `assess-v1` to each `image` subject. */
function judgedImagesSelect(at: string): string {
  return `
    SELECT subject, container, declaredDigest, observedDigest, sources,
      observedAt, staleAfter,
      CASE
        WHEN distinctObserved > 1 THEN 'conflicting'
        WHEN tagSeen = 0 AND unseen > 0 THEN 'not_assessable'
        WHEN tagSeen = 0 OR declaredDigest IS NULL THEN 'missing'
        WHEN staleAfter < ${at} THEN 'stale'
        ELSE 'established'
      END AS state,
      CASE
        WHEN declaredDigest IS NOT NULL AND observedDigest IS NOT NULL
          THEN observedDigest <> declaredDigest
        ELSE NULL
      END AS moved,
      CASE WHEN tagSeen = 0 THEN unseenIds ELSE seenIds END AS supportingIds,
      CASE WHEN distinctObserved > 1 THEN tagIds ELSE []::VARCHAR[] END AS conflictingIds,
      CASE WHEN tagSeen = 0 THEN NULL ELSE limitingReliability END AS bestReliability,
      CASE WHEN tagSeen = 0 THEN NULL ELSE limitingCredibility END AS bestCredibility
    FROM per_image_subject`;
}

function advisoryJsonSelect(at: string, iso: string): string {
  return `
    SELECT subject, container, CAST(to_json({
      'subject': subject, 'container': container, 'factor': 'known_advisories',
      'state': state, 'value': {'listed': listed, 'advisories': advisories},
      'supportingIds': supportingIds, 'conflictingIds': conflictingIds,
      'sources': sources,
      'bestReliability': bestReliability, 'bestCredibility': bestCredibility,
      'observedAt': ${isoSql("observedAt")}, 'staleAfter': ${isoSql("staleAfter")},
      'freshnessSeconds': CAST(epoch(${at}) - epoch(observedAt) AS BIGINT),
      'ruleVersion': '${ASSESSMENT_RULE_VERSION}', 'asOf': '${iso}'
    }) AS VARCHAR) AS json_row FROM judged_deps`;
}

function baseImageJsonSelect(at: string, iso: string): string {
  return `
    SELECT subject, container, CAST(to_json({
      'subject': subject, 'container': container, 'factor': 'base_image_drift',
      'state': state,
      'value': {
        'moved': moved,
        'declaredDigest': declaredDigest,
        'observedDigest': observedDigest
      },
      'supportingIds': supportingIds, 'conflictingIds': conflictingIds,
      'sources': sources,
      'bestReliability': bestReliability, 'bestCredibility': bestCredibility,
      'observedAt': ${isoSql("observedAt")}, 'staleAfter': ${isoSql("staleAfter")},
      'freshnessSeconds': CAST(epoch(${at}) - epoch(observedAt) AS BIGINT),
      'ruleVersion': '${ASSESSMENT_RULE_VERSION}', 'asOf': '${iso}'
    }) AS VARCHAR) AS json_row FROM judged_images`;
}

/**
 * `asOf` is interpolated into SQL, so it is re-rendered from a parsed date
 * rather than trusted as a string.
 */
function checkedIso(asOf: string): string {
  const at = Date.parse(asOf);
  if (Number.isNaN(at)) {
    throw new Error(`asOf ${JSON.stringify(asOf)} is not an ISO datetime`);
  }
  return new Date(at).toISOString();
}
