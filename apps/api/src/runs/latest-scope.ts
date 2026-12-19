import type { Axis, CollectionRun, Scope } from "@naught/shared";

/**
 * Where recorded runs are read from. An interface rather than the function
 * itself so that resolving a scope can be tested without a lake on disk.
 */
export interface ManifestStore {
  /** Every manifest under one axis, newest first. */
  manifests(axis: Axis): Promise<CollectionRun[]>;
}

/**
 * Operator-declared scopes from `naught.config.json` (ARCHITECTURE §8).
 * Allows a fresh deployment with an empty lake to run its first collection
 * without anyone opening a container shell.
 */
export interface ScopeConfigSource {
  configuredScope(axis: Axis): Scope | null;
  /** True only when the operator wrote `enabled: false` for this axis. */
  isDisabled(axis: Axis): boolean;
}

/** Default no-op config source for callers and tests without a config file. */
export class EmptyScopeConfigSource implements ScopeConfigSource {
  configuredScope(_axis: Axis): Scope | null {
    return null;
  }

  isDisabled(_axis: Axis): boolean {
    return false;
  }
}

/**
 * Resolves the scope to run on `axis`: takes the operator's declared scope in
 * `naught.config.json` first, and falls back to `latestScope` from prior runs.
 *
 * @example
 * const scope = await resolveAxisScope(manifests, configSource, 'deps');
 */
export async function resolveAxisScope(
  store: ManifestStore,
  configSource: ScopeConfigSource,
  axis: Axis,
): Promise<Scope | null> {
  const configured = configSource.configuredScope(axis);
  if (configured !== null) return configured;
  return latestScope(store, axis);
}

/**
 * The scope of the most recent run on this axis that recorded one, or null.
 *
 * "Look again" is the only thing the interface can ask for, because it is the
 * only thing it can ask for honestly: an operator clicking a button supplies
 * no lockfile path, and inventing one would point a run at something nobody
 * chose. Runs sealed before manifests carried a scope return null here, and
 * the caller refuses rather than guessing.
 *
 * @example
 * const scope = await latestScope(store, 'deps');
 * if (scope === null) throw new NoRecordedScopeError('deps');
 */
export async function latestScope(
  store: ManifestStore,
  axis: Axis,
): Promise<Scope | null> {
  const runs = await store.manifests(axis);
  return runs.find((run) => run.scope !== null)?.scope ?? null;
}
