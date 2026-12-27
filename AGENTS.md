# AGENTS.md — obsidian-rrcp

Guidelines for coding agents working in this repository.

## Git

- Commits are allowed in this repo. Keep them **atomic**: one logical change per commit.
- Use **clear one-liner messages** (imperative mood, no body required).

## Project

- This repository holds the **Reticulum RRCP sync and spooler plugin** for Obsidian as a single plugin, laid out at the repo root so it matches the Obsidian community plugin store conventions.
- Scope and phases: `docs/proposal_obsidian_rrcp.md`. Keep that work document up to date as phases land.
- Source is vanilla ES2022 JavaScript with inline JSDoc type annotations; type-checked with `tsc --checkJs`, bundled with esbuild. No TypeScript transpile step.
- Build/test/lint entry points are `make` targets (`make main.js`, `make check`, `make test`, `make lint`) — see `Makefile`.
- Plugin bundle must never edit note text; all state goes through the vault adapter into vault-relative sidecars.
