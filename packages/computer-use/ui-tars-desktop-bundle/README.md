---
description: "Row layer that mounts the UI-TARS desktop_task tool on macOS."
kind: "package-bundle"
---

# @deepseek-ai/dsh-ui-tars-desktop-bundle

English | [中文](README.zh.md)

## Summary

A Cordis row layer that inserts [`@deepseek-ai/dsh-ui-tars-desktop`](../ui-tars-desktop/README.md) with the id `ui-tars-desktop` and disables it outside macOS. The bundle module has no runtime code; [cordis.patch.yml](cordis.patch.yml) is its only contribution.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The [`web` profile bundles](../../util/official-bundles/README.md) include this bundle, so Desktop and `dsh web` load the `desktop_task` tool on macOS without further setup. Desktop packaging writes the product UI-TARS credentials into the insert entry; see [ui-tars-product-config.ts](../../../apps/desktop/scripts/ui-tars-product-config.ts). To add it to another profile, run `dsh plugin --profile <name> add @deepseek-ai/dsh-ui-tars-desktop-bundle`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The patch inserts one row whose `disabled` expression is true outside macOS, so the plugin never loads there. The mounted plugin owns the tool, the child process, and the configuration fields; see its [README](../ui-tars-desktop/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [UI-TARS desktop tool](../ui-tars-desktop/README.md) — the `desktop_task` tool, its configuration, and its runner.
- [Official bundles](../../util/official-bundles/README.md) — which profiles ship this bundle.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the [`ui-tars-desktop`](../ui-tars-desktop/README.md) plugin, whose `desktop_task` tool schema and results this bundle mounts.

#### KV Cache effect

The bundle adds no text of its own; the mounted plugin owns the request-prefix effect of its tool.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **macOS only** — the row disables the plugin on other platforms, where no UI-TARS desktop driver exists.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
