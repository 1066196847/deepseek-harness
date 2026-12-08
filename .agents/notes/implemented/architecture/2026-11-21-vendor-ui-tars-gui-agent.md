# Agent Note: Vendored UI-TARS GUIAgent for source modification

Status: implemented

English | [中文](2026-11-21-vendor-ui-tars-gui-agent.zh.md)

## Problem

`dsh-tool-ui-tars-desktop` ran its desktop automation runner on the published `@ui-tars/sdk` and `@ui-tars/operator-nut-js` 1.2.3 packages. The harness needs to modify GUIAgent behavior — the action loop, prompts, and operator handling — but a published npm package offers no source to edit, and patching its built output is neither auditable nor maintainable across upstream releases.

## Decision

Vendor both packages from `bytedance/UI-TARS-desktop` at commit `460bdafc902d205463161121f96a9d1652fbea97` (the 1.2.3 release commit) into `vendor/ui-tars-sdk/` and `vendor/ui-tars-operator-nut-js/`, re-scoped to `@deepseek-ai/ui-tars-sdk` and `@deepseek-ai/ui-tars-operator-nut-js` under the existing [rescope mechanism](../../../../docs/rescope.md). The runner imports the re-scoped names; the packages build as ESM-only workspace members at Harness version 1.3.0. `@ui-tars/shared` and `@ui-tars/action-parser` stay on npm at 1.2.3 because the harness does not modify them. Every local divergence is recorded in [vendor/README.md](../../../../vendor/README.md) entry P19, and future upstream syncs follow the vendoring procedure there.

## Alternatives considered

**Runtime monkey-patching of the published GUIAgent** reaches minified built code without type-level access, breaks silently on upstream bumps, and leaves no auditable record of what the harness changed.

**`pnpm patch` on the published tarballs** patches built output rather than source, conflicts on every version bump, and cannot restructure entries or dependencies.

**A git submodule or an external fork repository** leaves the single-lockfile workspace build and the release pipeline, duplicating the ownership that the vendoring policy already gives pinned source copies.

**Reimplementing GUIAgent inside the harness** discards upstream parity and the model/action-parser integration that the nut-js operator and the UI-TARS model protocol depend on.

## Consequences

GUIAgent source is editable at `vendor/ui-tars-sdk/src/GUIAgent.ts` and ships through the normal `build:artifacts` pipeline; the sdk's three `exports` entries (`index`, `core`, `constants`) are bundled as separate single-entry passes. The sdk declares `uuid`, which upstream imports without declaring, and the operator drops an unused `@ui-tars/shared` dependency. The third-party notices generator now discloses Apache-2.0 alongside MIT for vendored packages, and the repository's vitest lanes run the vendored upstream unit tests. Upstream syncs must re-apply P19 and keep the pinned-commit manifest current.
