---
setup:
  - bun install --frozen-lockfile
---

A Bun-only prifly extension: one install, then `bun test`, `bun run typecheck` and
`bun run check` (biome) are the gate.

Outside the worktree the install relies on `bun` on PATH and an ssh key GitHub accepts for
`jimmy927/prifly-extension-api`: the types come from
`git+ssh://git@github.com/jimmy927/prifly-extension-api.git` at a tag.
