---
description: "模型可调用的 desktop_task 工具，每次调用在独立的 macOS 子进程中运行一个 UI-TARS GUI-agent 任务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-tars-desktop

[English](README.md) | 中文

## 概述

注册 `desktop_task` 工具。每次调用在独立的 Electron 子进程中运行一个 UI-TARS GUI-agent 任务：截取屏幕、向配置的 UI-TARS 模型询问下一个动作、并通过 vendored 的 nut-js operator 操控鼠标和键盘。每个 Host 进程同一时间只运行一个任务。该插件仅在 macOS 上加载。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知局限与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

[`web` profile 的 bundles](../../util/official-bundles/README.zh.md) 已包含 [UI-TARS desktop bundle](../ui-tars-desktop-bundle/README.zh.md)，因此 Desktop 和 `dsh web` 在 macOS 上无需额外配置即可加载本插件。Desktop 打包会把产品级 UI-TARS 凭据写入该 bundle 的 insert 条目；参见 [ui-tars-product-config.ts](../../../apps/desktop/scripts/ui-tars-product-config.ts)。如需自定义组合，可在 `tools` 服务旁挂载本插件：

```yaml
- name: '@deepseek-ai/dsh-ui-tars-desktop'
  config:
    maxLoopCount: 24
    baseURL: https://<ui-tars-endpoint>
    apiKey: <key>
    model: <model-name>
```

| 字段 | 含义 |
|---|---|
| `maxLoopCount` | 每个任务的最大「截图-决策-动作」轮数；默认 24。 |
| `baseURL`、`apiKey`、`model` | UI-TARS 端点、凭据和模型名称。 |

环境变量 `UI_TARS_BASE_URL`、`UI_TARS_API_KEY` 和 `UI_TARS_MODEL` 会覆盖上述三个端点字段。调用时通过字符串参数 `goal` 传入完整目标，返回包含 `status`、`needsUserInput`、`elapsedMs` 和 `agentReport` 的 JSON 字符串。传入 `goal: "__ping__"` 只检查注册状态并返回 `DESKTOP_TASK_PONG`，不会加载桌面驱动或移动指针。取消 Session 会终止子进程。

每轮运行都会覆盖 `$DSH_HOME/logs/gui-agent.log`（runner 每一步一行，本地时间），并把带标注的截图保存到 `$DSH_HOME/logs/gui-agent-actions/`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

Host 用 `process.execPath` 启动 `runner/agent-runner.mjs`，使子进程保持 Node 模式并继承启动链的 macOS 屏幕录制权限。子进程在加载 `libnut` 之前把自身切换为 accessory 激活策略，Host 从不加载 `libnut`。runner 在 stdout 上输出 NDJSON 的 `status`、`done` 和 `failed` 行；插件记录每条状态，并在收到第一条 `done` 或 `failed` 行时结束。runner 驱动 vendored 的 [`ui-tars-sdk`](../../../vendor/ui-tars-sdk/README.md) 和 [`ui-tars-operator-nut-js`](../../../vendor/ui-tars-operator-nut-js/README.md)，其本地修改记录在 [vendor/README.md](../../../vendor/README.md)。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [UI-TARS desktop bundle](../ui-tars-desktop-bundle/README.zh.md) — 在 macOS 上挂载本插件的 row layer。
- [Computer use](../../../docs/subsystems/computer-use.zh.md) — DSH 面向 macOS 和 Windows 的原生 CUA provider。
- [Vendored UI-TARS GUI agent](../../../.agents/notes/implemented/architecture/2026-11-21-vendor-ui-tars-gui-agent.zh.md) — 为什么要 vendor SDK 和 operator。

-----

<a id="model-experience"></a>
## 模型体验

### 请求上下文与条件

#### 模型看到什么

[`desktop_task` 工具](../../../docs/tool-catalog.zh.md#deepseek-aidsh-ui-tars-desktop)：它的描述、必填的 `goal` 字符串，以及包含 `status`、`needsUserInput`、`elapsedMs` 和 `agentReport` 的 JSON 结果字符串。只要插件被挂载，该工具就会出现在工具列表中。若任务运行期间又有调用到达，会以 `已有桌面任务正在执行` 失败；凭据缺失时，子进程启动之前就会失败。

#### Token 影响

schema 部分固定：该工具条目为每个列出工具的请求增加固定数量的 token。每条结果追加一次运行的 JSON 字段；`agentReport` 是 GUI agent 自己生成的文本，本包不限制其长度。

#### KV Cache 影响

注册的 schema 是每个请求中稳定重复的前缀。工具结果追加到会话中，不会替换之前的请求 token；本包没有任何会使已可复用前缀失效的行为。

## 已知局限与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **仅支持 macOS** — runner 依赖 macOS 屏幕录制和 accessory 激活策略；bundle row 在其他平台上保持该插件禁用。
- **每个 Host 进程一个任务** — 鼠标和键盘是独占的，运行中的任务结束前，新的调用会失败；不同的 DSH 进程仍可能同时操作同一个桌面。
- **完成状态由模型报告** — `agentReport` 是 GUI agent 自己的陈述；本包不验证屏幕上的实际结果。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

无。

</details>
