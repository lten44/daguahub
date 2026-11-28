# UI 组件库选型与升级

- 版本：v1 · 2026-11-28
- 结论：**采用 Radix UI（无样式原语/headless）作为交互原语层，视觉全部由现有 CSS 令牌层提供；不引入 Ant Design / MUI / Mantine / shadcn 整套主题。**

## 一、为什么是 Radix

| 候选 | 能不能用 | 理由 |
|---|---|---|
| **Radix UI 原语**（`@radix-ui/react-*`） | ✅ 选它 | 只给行为与无障碍（焦点陷阱、键盘导航、ARIA、碰撞定位），不给像素；和现有 9 张令牌表、`ui-audit` 的 12 类规则零冲突；按需安装，单包 5–20KB |
| Ant Design / MUI / Mantine | ❌ | 自带整套视觉体系与全局 reset，会和 `styles/*.css` 的令牌体系打架，`ui-audit` 立刻爆表；体积 300KB+ |
| shadcn/ui | ⚠️ 部分借鉴 | 它本质是「Radix + Tailwind 类名」，我们没有 Tailwind；只借它的组件结构思路，不搬它的样式 |
| 继续手写 | ⚠️ 仅限已做好的 | `ui/Modal.tsx`、`ui/ConfirmDialog.tsx` 已经是原生 `<dialog>` + `showModal()` 的规范实现（焦点管理、ESC、backdrop 都对），**保持不动**，不需要换 |

一句话：**Radix 管「怎么动、怎么读屏」，我们的 CSS 管「长什么样」。**

## 二、已升级（本轮）

| 组件 | 位置 | 说明 |
|---|---|---|
| Tooltip | `apps/web/src/ui/Tooltip.tsx` | `TooltipProvider` 在 `App.tsx` 顶层（`delayDuration=400 skipDelayDuration=120`）；`CanvasToolbar` 的 `DockButton` 全部套 Tooltip，保留原 `title`/`aria-label`/`aria-disabled` |
| Tabs | `apps/web/src/ui/Tabs.tsx` | `AssetHub` 的「全部/人物/场景/道具/其它」换成 Radix `Root/List/Trigger`，视觉仍走 `.ah-tabs` 原样式（`className` 透传，`is-active` 由状态给出） |
| 样式 | `apps/web/src/styles/overlays.css` 末尾 | `.ui-tooltip` / `.ui-tooltip-arrow` / `.ui-tabs` / `.ui-tab` / `.ui-select-*`，全部用 `--sp-*`、`--r-*`、`--elevated-bg`、`--soft-bg`、`--accent` 令牌，无裸色值、无裸圆角、无裸阴影 |
| Select（第二轮） | `apps/web/src/ui/Select.tsx` | Radix Select 封装（`ariaLabel/value/onValueChange/options`）；已迁移 9 处：`SettingsDialog`（网格）、`CloudModelsPanel`（类型/协议）、`workbench/VideoDigestPanel`（文本模型/浏览器）、`extensions/ExtensionsWorkspace`（模型/提供方类型）、`NodeComposer`（扩写规则/视频检查点，带 `nodrag` 防拖拽误触） |
| Tabs（第三轮） | `apps/web/src/ResourceCenter.tsx` | 资源中心 7 个分类 tab 换 Radix Tabs，键盘方向键可切、`aria-selected` 由 Radix 维护，计数徽章保留 |

## 三、后续迁移清单（按收益排序）

| 优先 | 目标 | 换成的 Radix 原语 | 现状痛点 |
|---|---|---|---|
| ~~P1~~ | 右键菜单 `ContextMenu.tsx` | **已换 Radix DropdownMenu**（S21，`@radix-ui/react-dropdown-menu`） | 2026-11-28：0×0 锚点承接鼠标坐标，定位/翻转/视口夹取交给 floating-ui；方向键、typeahead、Esc、`onSelect` 后关闭全由 Radix 提供；原手工 clamp 与 `useMenuKeys` 从此路移除，焦点回还自己接管 |
| P1 | ~~各处下拉选择~~ ✅ 已完成 **23 处** | `@radix-ui/react-select` | 已迁移：SettingsDialog、CloudModelsPanel、VideoDigestPanel、ExtensionsWorkspace、NodeComposer（9 处）+ VoiceWorkspace 全 10 处 + AssetManager 3 处 + DirectorAssetChoice（带 `groups` 分组）；`DirectorWorkspace` 15 处与 `studio/*` 16 处仍为原生，按「旧视图不新增」暂不动 |
| P2 | 长列表（资源库、模型库、音色 1491 条） | `@radix-ui/react-scroll-area` | 现在依赖原生滚动条，暗色下观感不一致 |
| P2 | 操作反馈 | `@radix-ui/react-toast` | 现在 `toast` 是自己写的定时器，缺暂停/堆叠规范 |
| P3 | 侧滑抽屉（资产详情、溯源） | `@radix-ui/react-dialog`（带 `side` 变体） | 现在手写 `transform` + 遮罩 |
| 不做 | Modal / ConfirmDialog | 保持原生 `<dialog>` | 已达标，替换只增加风险 |

## 四、硬约束（迁移时必须守）

1. 新组件只加**行为**，视觉一律走令牌变量；`border-radius` 用 `var(--r-*)`，间距用 `var(--sp-*)`，禁止裸 `12px` / `999px`（`ui-audit` 的 `BARE_RADIUS` 会抓）。
2. 图标尺寸用**偶数**（`size={16}`），`ICON_SIZE` 规则会抓奇数。
3. 字号只允许 9/10/11/12/13/14/20px 档位。
4. 每次换组件后跑：`node daguahub/scripts/ui-audit.mjs`（合计必须仍 ≤ 3，当前 3）、`npx tsc --noEmit`、`npx vitest run`（当前基线 **62 文件 / 381 例**）。
5. 冒烟必须验键盘：Tab 能进出、Esc 能关、焦点回到触发元素。

## 5. 实施台账（2026-11-28）

| 项 | 状态 | 提交 |
|---|---|---|
| Tooltip（画布工具条全套） | 已上 `@radix-ui/react-tooltip` | `097baa2` |
| Tabs（资产中枢/资源中心 7 分类） | 已上 `@radix-ui/react-tabs` | `097baa2`、`ca15907` |
| Select（23 处：设置/云端/视频摘要/扩展/节点编辑器/音频工作台 10 处/资产面板 3 处/导演选材） | 已上 `@radix-ui/react-select`，支持 `groups` 复现 optgroup | `0adb09c`、`c7bf2ec`、`12f576b`、`eaeb52b` |
| 右键菜单 | 已换 `@radix-ui/react-dropdown-menu`（0×0 锚点 + `.dg-menu` 令牌样式） | `S21` |
| Modal / ConfirmDialog | 保持原生 `<dialog>` | — |

**剩余未换**：无——`apps/web/src` 下原生 `<select>` 已清零（S21，旧视图 31 处全部迁移）。带搜索的 `AddNodeMenu` / `ComposerSelect` 仍是原生 popover + 自带键盘逻辑（Radix 无 Combobox，硬换负收益）。

**画布控制器拆分（S9）**：`App.tsx` 2146 → 12 行（`CanvasWorkspace.tsx` 承接），后者 2146 → **1490 行**，按「状态 / 动作 / 渲染」分层：`useCanvasAutosave`、`useCanvasLoad`、`useCanvasActions`、`useCanvasShortcuts`、`useCanvasMenuHandlers` 五个 hook + `canvasRestore/canvasDelete/canvasNodeOps/canvasShortcuts/canvasPersist` 五个纯函数模块 + `CanvasTopBar/CanvasOverlays/CanvasDialogs/CanvasFooter` 四个渲染单元。
