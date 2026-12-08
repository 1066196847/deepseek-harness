---
description: "在 macOS 上挂载 UI-TARS desktop_task 工具的 row layer。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-ui-tars-desktop-bundle

[English](README.md) | 中文

## 概述

一个 Cordis row layer，以 id `ui-tars-desktop` 插入 [`@deepseek-ai/dsh-ui-tars-desktop`](../ui-tars-desktop/README.zh.md)，并在 macOS 以外的平台上禁用它。bundle 模块没有运行时代码；[cordis.patch.yml](cordis.patch.yml) 是它唯一的贡献。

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

[`web` profile 的 bundles](../../util/official-bundles/README.zh.md) 已包含本 bundle，因此 Desktop 和 `dsh web` 在 macOS 上无需额外配置即可加载 `desktop_task` 工具。Desktop 打包会把产品级 UI-TARS 凭据写入 insert 条目；参见 [ui-tars-product-config.ts](../../../apps/desktop/scripts/ui-tars-product-config.ts)。若要添加到其他 profile，运行 `dsh plugin --profile <name> add @deepseek-ai/dsh-ui-tars-desktop-bundle`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

patch 插入一条 row，其 `disabled` 表达式在 macOS 以外的平台上为真，因此插件不会在那里加载。被挂载的插件拥有工具、子进程和配置字段；参见其 [README](../ui-tars-desktop/README.zh.md)。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [UI-TARS desktop 工具](../ui-tars-desktop/README.zh.md) — `desktop_task` 工具、其配置和 runner。
- [Official bundles](../../util/official-bundles/README.zh.md) — 哪些 profile 随附本 bundle。

-----

<a id="model-experience"></a>
## 模型体验

间接相关：通过 [`ui-tars-desktop`](../ui-tars-desktop/README.zh.md) 插件，本 bundle 挂载了它的 `desktop_task` 工具 schema 和结果。

#### KV Cache 影响

bundle 自身不添加任何文本；被挂载的插件负责其工具带来的请求前缀影响。

## 已知局限与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **仅支持 macOS** — 该 row 在其他平台上禁用插件，因为那些平台没有 UI-TARS 桌面驱动。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

无。

</details>
