# ADR 0001: Bun workspace for the new lab

- Status: accepted
- Date: 2026-11-29

## Context

The legacy CLI lives on `main` with a Node/npm/Prisma setup. The new distributed
systems lab needs a clean runtime with fast local scripts, native TypeScript, and
a single lockfile.

## Decision

Use a Bun workspace on the `dev-bun` branch. `bun.lock` is authoritative; the old
`package-lock.json` is removed. Scripts use `bun run`, tests use `bun test`, and
TypeScript is checked with `tsc --noEmit` in strict mode.

## Consequences

- Legacy code remains untouched and is not part of the workspace architecture.
- Contributors must install Bun 1.4+; npm workflows are not supported for the lab.
- Dependencies are pinned in `package.json` and resolved through `bun.lock`.
