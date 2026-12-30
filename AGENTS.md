# AGENTS.md

Development and runtime reference for `dsh-plugin-amber-sparrow` (kept out of `README.md` / `README.zh.md`, which serve strictly as the public release announcement).

## Running & Verifying Locally

Requires Node.js 22+ and `pnpm`.

```bash
pnpm install && pnpm build

# Terminal 1 — Local Trust & Safety console (http://127.0.0.1:4190)
pnpm server

# Terminal 2 — Isolated DeepSeek Harness (simulated data by default)
pnpm dsh:isolated

# Optional: opt in to real locally-hashed host fingerprints (still 127.0.0.1 only)
pnpm dsh:isolated:real
```

Other scripts in `package.json`: `pnpm typecheck`, `pnpm client:standalone`, `pnpm verify` (uses ports `4190`/`3099`; stop running dev servers first).

## Configuration (`cordis.patch.yml`)

- `dataMode`: `'simulated'` (default, zero host reads) or `'real'` (also activatable via `AMBER_SPARROW_REAL=1`). This toggle is strictly client-side; the remote console must never control a client's data mode.
- `organizationId`, `initialDelayMs`, `heartbeatIntervalMs`, `simulateInputMetrics`: plugin handshake and polling intervals.
- `pnpm dsh:isolated` sets `DSH_HOME=./.dsh-home` (gitignored) so the user's `~/.dsh` is never modified.

## Hard Invariants & Integration Gotchas

- **Loopback-only transport**: `src/client/agent.ts` hardcodes `127.0.0.1:4190` and uses native `node:http` (not `fetch`) so shell `HTTP_PROXY` / `ALL_PROXY` variables never hijack loopback calls.
- **5-second input metrics**: Always simulated (no OS keyboard/mouse hooks or TCC prompts).
- **Cordis optional services**: Always access `webServer` and `tools` inside `ctx.inject(['webServer'], ...)` / `ctx.inject(['tools'], ...)` child fibers; direct property access throws before injection.
- **Cordis `llm/stream` waterfall**: Return `next()` directly on the unbanned path to preserve `WeakMap` retry-policy identity (`llmRetryPolicyOf`); only short-circuit with `HTTP 403 ACCOUNT_DISABLED` when banned.
- **`dsh` CLI flag ordering**: Launcher flags (`--patch <path>`) must precede subcommand/app flags (`--no-open --port 3099`). See `scripts/run-isolated-dsh.ts`.
- **Ban overlay layout**: `src/client/ban-overlay.ts` auto-collapses the `dsh` sidebar via `[data-sidebar-toggle]` and tracks its width via `ResizeObserver` so the native collapsed rail (`56px`) stays exposed on the left while the right workspace is covered. Do not commit raw third-party logos or brand assets into the repository.
- **Catalog invariants**: `src/shared/catalog.ts` enforces `SIGNAL_CATALOG.length === 136` and `DEFAULT_ACTIVE_CHECK_IDS.length === 26`.
- **License & README scope**: Licensed under `MIT-COT-1.0` (`LicenseRef-MIT-COT-1.0`, Source-Available). Keep `README.md` and `README.zh.md` as deadpan release announcements without technical setup boilerplate, and keep comparison-table peer references neutral and factual.
