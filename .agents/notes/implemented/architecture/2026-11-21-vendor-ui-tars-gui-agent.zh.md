# Agent Note：为源码修改而 vendor 的 UI-TARS GUIAgent

Status: implemented

[English](2026-11-21-vendor-ui-tars-gui-agent.md) | 中文

## 问题

`dsh-tool-ui-tars-desktop` 的桌面自动化 runner 依赖已发布的 `@ui-tars/sdk` 与 `@ui-tars/operator-nut-js` 1.2.3 包。harness 需要修改 GUIAgent 的行为——动作循环、提示词与 operator 处理——但已发布的 npm 包没有可编辑的源码，而修补其构建产物既不可审计，也无法在上游版本迭代中维护。

## 决策

将两个包从 `bytedance/UI-TARS-desktop` 的 commit `460bdafc902d205463161121f96a9d1652fbea97`（1.2.3 发布 commit）vendor 到 `vendor/ui-tars-sdk/` 与 `vendor/ui-tars-operator-nut-js/`，按现有 [rescope 机制](../../../../docs/rescope.zh.md)重命名为 `@deepseek-ai/ui-tars-sdk` 与 `@deepseek-ai/ui-tars-operator-nut-js`。runner 改为 import 重命名后的包名；两个包以 ESM-only workspace 成员构建，Harness 版本为 1.3.0。`@ui-tars/shared` 与 `@ui-tars/action-parser` 保留 npm 1.2.3，因为 harness 不修改它们。所有本地差异记录在 [vendor/README.md](../../../../vendor/README.md) 的 V31 条目中，后续上游同步遵循其中的 vendoring 流程。

## 曾考虑的替代方案

**对已发布 GUIAgent 做运行时 monkey-patch**：只能触及压缩后的构建代码，没有类型层访问，上游升级时会静默失效，且不留任何可审计的修改记录。

**对发布 tarball 使用 `pnpm patch`**：修补的是构建产物而非源码，每次版本升级都会冲突，也无法重构入口或依赖。

**git submodule 或外部 fork 仓库**：脱离单一 lockfile 的 workspace 构建与发布流水线，重复了 vendoring 政策已赋予 pinned 源码副本的所有权。

**在 harness 内重新实现 GUIAgent**：丢失与上游的一致性，以及 nut-js operator 和 UI-TARS 模型协议所依赖的模型/action-parser 集成。

## 后果

GUIAgent 源码可在 `vendor/ui-tars-sdk/src/GUIAgent.ts` 直接编辑，并经正常 `build:artifacts` 流水线发布；sdk 的三个 `exports` 入口（`index`、`core`、`constants`）以独立单入口 pass 分别打包。sdk 声明了上游漏声明的 `uuid`，operator 删除了未使用的 `@ui-tars/shared` 依赖。第三方声明生成器现在对 vendored 包同时披露 Apache-2.0 与 MIT，仓库的 vitest lane 运行 vendored 的上游单测。上游同步必须重新应用 V31，并保持 pinned-commit manifest 为最新。
