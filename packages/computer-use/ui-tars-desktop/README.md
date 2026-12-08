---
description: "Model-facing desktop_task tool that runs one UI-TARS GUI-agent task per call in a dedicated macOS child process."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-tars-desktop

English | [中文](README.zh.md)

## Summary

Registers the `desktop_task` tool. Each call runs one UI-TARS GUI-agent task in a dedicated Electron child process that captures the screen, asks the configured UI-TARS model for the next action, and drives the mouse and keyboard through the vendored nut-js operator. One task runs at a time per Host process. The plugin loads on macOS only.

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

The [`web` profile bundles](../../util/official-bundles/README.md) include the [UI-TARS desktop bundle](../ui-tars-desktop-bundle/README.md), so Desktop and `dsh web` load this plugin on macOS without further setup. Desktop packaging writes the product UI-TARS credentials into the bundle's insert entry; see [ui-tars-product-config.ts](../../../apps/desktop/scripts/ui-tars-product-config.ts). For a custom composition, mount the plugin beside the `tools` service:

```yaml
- name: '@deepseek-ai/dsh-ui-tars-desktop'
  config:
    maxLoopCount: 24
    baseURL: https://<ui-tars-endpoint>
    apiKey: <key>
    model: <model-name>
```

| Field | Meaning |
|---|---|
| `maxLoopCount` | Maximum screenshot-decision-action rounds per task; defaults to 24. |
| `baseURL`, `apiKey`, `model` | UI-TARS endpoint, credential, and model name. |

The `UI_TARS_BASE_URL`, `UI_TARS_API_KEY`, and `UI_TARS_MODEL` environment variables override the three endpoint fields. A call passes the complete objective as the string argument `goal` and returns a JSON string with `status`, `needsUserInput`, `elapsedMs`, and `agentReport`. Passing `goal: "__ping__"` checks the registration and returns `DESKTOP_TASK_PONG` without loading the desktop driver or moving the pointer. Cancelling the Session terminates the child process.

Each run overwrites `$DSH_HOME/logs/gui-agent.log` with one local-time line per runner step and saves annotated screenshots under `$DSH_HOME/logs/gui-agent-actions/`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host spawns `runner/agent-runner.mjs` with `process.execPath`, so the child stays in Node mode and keeps the launch chain's macOS screen-capture permission. The child switches itself to the accessory activation policy before `libnut` loads, and the Host never loads `libnut`. The runner reports NDJSON `status`, `done`, and `failed` lines on stdout; the plugin logs each status and settles on the first `done` or `failed` line. The runner drives the vendored [`ui-tars-sdk`](../../../vendor/ui-tars-sdk/README.md) and [`ui-tars-operator-nut-js`](../../../vendor/ui-tars-operator-nut-js/README.md) packages, whose local modifications [vendor/README.md](../../../vendor/README.md) records.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [UI-TARS desktop bundle](../ui-tars-desktop-bundle/README.md) — the row layer that mounts this plugin on macOS.
- [Computer use](../../../docs/subsystems/computer-use.md) — DSH's native CUA providers for macOS and Windows.
- [Vendored UI-TARS GUI agent](../../../.agents/notes/implemented/architecture/2026-11-21-vendor-ui-tars-gui-agent.md) — why the SDK and operator are vendored.

-----

<a id="model-experience"></a>
## Model Experience

### Request context and condition

#### What the model sees

The [`desktop_task` tool](../../../docs/tool-catalog.md#deepseek-aidsh-ui-tars-desktop): its description, the required `goal` string, and a JSON result string with `status`, `needsUserInput`, `elapsedMs`, and `agentReport`. The tool is listed whenever the plugin is mounted. A call that arrives while a task is running fails with `已有桌面任务正在执行`, and a missing credential fails before the child process starts.

#### Token effect

Fixed for the schema: the tool entry adds a constant number of tokens to every request that lists tools. Each result appends the JSON fields of one run; `agentReport` is the GUI agent's own text, and this package does not bound its length.

#### KV Cache effect

The registered schema is a stable repeated prefix in every request. Tool results append to the conversation and never replace earlier request tokens; nothing in this package invalidates an already reusable prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **macOS only** — the runner uses macOS screen capture and the accessory activation policy; the bundle row keeps the plugin disabled on other platforms.
- **One task per Host process** — mouse and keyboard are exclusive, so a second call fails until the running task settles; separate DSH processes can still operate the same desktop.
- **Completion is model-reported** — `agentReport` is the GUI agent's own account; this package does not verify the on-screen outcome.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
