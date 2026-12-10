# TODO

Tasks to pick up next, written in ASD-STE100.

## Verify Phase 1 in the browser

- [ ] Run `make dev` and open `http://localhost:3000`.
- [ ] Confirm that the `deps` axis shows subjects, coverage, delta, and blind spots.
- [ ] Click an axis with no data (for example, `image`) and confirm that the table, delta strip, and blind spots panel state that no collector ran on that axis.
- [ ] Click a subject row, copy the browser URL (`?axis=deps&subject=...`), and open it in a new tab to confirm that the same axis and subject dossier open.
- [ ] Open `/?axis=invalid` and confirm that the page falls back to `deps`.

## Apply ASD-STE100 to existing files

- [ ] Audit and rewrite existing `*.md` files in ASD-STE100 as required by [AGENTS.md](./AGENTS.md).
- [ ] Audit and rewrite existing user-facing UI labels, verdicts, CLI output, and error messages in ASD-STE100.

## Choose the next milestone

- [ ] Review open Phase 2 tasks in [BACKLOG.md](./BACKLOG.md):
  - The image collector has no way to learn its declared digest.
  - `GET /axes` cannot say "cannot be computed here".
  - A deployed Naught has no way to record its first scope.
  - Manifests for runs written before manifests existed.
  - `@blueprintjs/table` does not render under React 19.
- [ ] Decide whether to migrate collectors to Go (Project Fenrir). If yes, update [RFC 003](./docs/references/rfcs/003-migrating-collectors-to-golang-fenrir.md) to match lake schema version 2 in [lake-schema.md](./docs/references/lake-schema.md), and add the capability to [ROADMAP.md](./ROADMAP.md).
