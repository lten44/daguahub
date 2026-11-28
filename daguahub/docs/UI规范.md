# Daguahub UI 规范

> 版本 1.0 · 2026-11-19 · 适用 `apps/web` 全部界面
>
> 这份文档是**唯一裁决依据**。写样式前先查这里；这里没有的值，要么加进规范，要么不要用。

## 为什么要有这份规范

盘点前的实测数据（`styles.css` + 四个独立样式表）：

| 维度 | 现状 | 问题 |
|---|---|---|
| 字号 | 16 种，其中 **5 种是半像素**（8.5/9.5/10.5/11.5/12.5px，共 36 处） | 有人按 0.5px 递增调字，9 档字号长成了 16 档 |
| 圆角 | 16 种（4/5/6/7/8/9/10/11/12/14/16px + 999/99/50%） | 九档圆角并存，同一类卡片不同角落不一样 |
| 间距 | gap 15 种、padding 25 种 | 5/7/9/10/14/18px 混用，没有 8 的倍数节奏 |
| 层级 | z-index 21 种（2/3/4/5/8/10/12/20/30/32/35/40/50/60/80/90/100/190/200/300/**1500**） | 无阶梯，1500 是野值 |
| 颜色 | 101 种字面量，含 **19 种深灰**（#1d1d1d/#1e1e1e/#1f1f1f/#232323/#242424/#262626/#292929/#2a2a2a/#2d2d2d/#2f2f2f/#303030/#333/#343434/#363636/#383838/#3a3a3a/#3d3d3d/#444/#4b4b4b） | 语义色 token 齐全却不用，各处自由取灰 |

**结论**：项目不缺 token（语义色已有 30 个、皮肤 7 套 × 2 模式），缺的是**字号/间距/圆角/层级四组 token**，以及**「不许写裸值」的纪律**。

---

## 一、唯一事实源

```
apps/web/src/styles.css  :root { … }        ← 全部 token 定义在这里
apps/web/src/theme.tsx   ThemeProvider      ← 只注入皮肤色（--app-bg … --accent），不定义尺寸
```

**禁止**在组件里 `style={{ fontSize: 13 }}`，禁止新开 `.css` 文件定义颜色。四个独立样式表（`director.css` / `directorProjects.css` / `directorFlow.css` / `taskQueue.css`）只允许写布局与结构，**颜色与字号必须引 token**。

---

## 二、字号：7 档，禁止半像素

```css
--fs-xs:   0.5625rem;  /*  9px · 角标、单位、极小说明 */
--fs-sm:   0.625rem;   /* 10px · 辅助说明、时间戳、次级标签 */
--fs-base: 0.6875rem;  /* 11px · 正文、按钮、表单 */
--fs-md:   0.75rem;    /* 12px · 卡片标题、区块标签 */
--fs-lg:   0.8125rem;  /* 13px · 面板标题、强调正文 */
--fs-xl:   0.875rem;   /* 14px · 对话框标题 */
--fs-2xl:  1.25rem;    /* 20px · 页面主标题（多数场景用 h1 继承） */
```

**定档依据**是现有频次最高值：12px(93) / 11px(77) / 10px(44) / 9px(37) / 13px(30) / 14px(11)。取它们当档位，改造量最小。

**迁移映射**（半像素与零散值一律归位）：

| 现值 | 归到 | 理由 |
|---|---|---|
| 0.5313rem (8.5px) | `--fs-xs` 9px | 太小已到可读下限 |
| 0.5625rem (9px) | `--fs-xs` | 已是档位 |
| 0.5938rem (9.5px) | `--fs-xs` 9px | 半像素 |
| 0.625rem (10px) | `--fs-sm` | 已是档位 |
| 0.6563rem (10.5px) | `--fs-sm` 10px | 半像素 |
| 0.6875rem (11px) | `--fs-base` | 已是档位 |
| 0.7188rem (11.5px) | `--fs-base` 11px | 半像素 |
| 0.75rem (12px) | `--fs-md` | 已是档位 |
| 0.7813rem (12.5px) | `--fs-md` 12px | 半像素 |
| 0.8125rem (13px) | `--fs-lg` | 已是档位 |
| 0.875rem (14px) | `--fs-xl` | 已是档位 |
| 0.9375rem (15px) | `--fs-xl` 14px 或 `--fs-2xl` 20px | 看是不是标题 |
| 1.0625rem (17px) | `--fs-2xl` 20px | 散值 |
| 1.125rem (18px) | `--fs-2xl` 20px | 散值 |
| 1.3125rem (21px) | `--fs-2xl` 20px | 散值 |

**为什么用 rem**：200% 文本缩放下要跟着长大（已实测 8 个面板 + 7 个设置分区无裁剪）。**禁止写 px 字号**。

**明确禁止**：`text-[13px]` 这类 Tailwind 任意值。项目里 148 处已在阶段 36 改成 rem，新代码不许再写。

---

## 三、间距：8 的节奏 + 10px 例外

```css
--sp-1:  2px;   /* 图标与文字之间、极紧 */
--sp-2:  4px;   /* 行内元素 */
--sp-3:  6px;   /* 紧凑控件内边距 */
--sp-4:  8px;   /* 基准：控件间距、卡片内边距 */
--sp-5: 10px;   /* 表单行、列表项 */
--sp-6: 12px;   /* 区块内边距 */
--sp-7: 16px;   /* 区块之间 */
--sp-8: 24px;   /* 面板级留白 */
--sp-9: 32px;   /* 页面级留白 */
```

**定档依据**：gap 频次 8(73) / 6(43) / 10(30) / 12(25) / 7(21) / 5(19) / 4(18)。保留 10px 是因为它有 30 次真实使用，硬归到 8/12 会改动过多布局。

**迁移映射**：

| 现值 | 归到 |
|---|---|
| 1px / 3px | `--sp-1` 2px 或 `--sp-2` 4px |
| 5px | `--sp-3` 6px 或 `--sp-2` 4px |
| 7px | `--sp-4` 8px 或 `--sp-3` 6px |
| 9px | `--sp-5` 10px 或 `--sp-4` 8px |
| 14px | `--sp-6` 12px 或 `--sp-7` 16px |
| 18px | `--sp-7` 16px |

**padding 简写**要拆成逻辑属性或单值，避免 `6px 9px` 这种两维都非档位的组合。

**margin 和 padding 同一套档位**，也进审计。批次上它比 padding 晚一轮（padding 307 处、
margin 43 处），漏下来的都是 1/3/5/7/13/14/18/20/22px 这类微调值。判据边界：

- **负 margin 不查** —— 负值是有意的负向补偿（吸边、视觉居中偏移），不按档位判
- `auto` / `calc()` / `env()` 不查
- 只查声明里的 px，`margin: 0` 与 `%` 不查

---

## 四、圆角：5 档

```css
--r-sm:   6px;    /* 小控件：标签、chip、输入框 */
--r-md:   8px;    /* 基准：按钮、卡片、下拉 */
--r-lg:  10px;    /* 大容器：面板、对话框 */
--r-xl:  14px;    /* 特大：整页卡片、预览舞台 */
--r-full: 999px;  /* 胶囊：状态徽标、头像、分段控件 */
```

**定档依据**：8px(46) / 999px(38) / 7px(31) / 6px(30) / 9px(22) / 10px(14) / 14px(11) / 12px(11)。

**迁移映射**：5px→`--r-sm` 6px；7px→`--r-md` 8px；9px→`--r-md` 或 `--r-lg`；11px/12px→`--r-lg` 10px；16px→`--r-xl` 14px；`50%` 只用于真正的圆形头像，其余改 `--r-full`。

**必须用 token**：所有单值圆角一律写 `var(--r-*)`，不再写 `8px` / `999px` 这种字面量 —— 它们在档位上、`OFF_SCALE` 查不出来，所以新增 `BARE_RADIUS` 一类专门拦。**唯一豁免是多值形状**：气泡尾巴 `10px 10px 2px 10px`、页签顶角 `14px 14px 0 0` 这类表达「哪几个角」的，保留字面量。

**注意**：现有 `--dg-radius: 12px` / `--dg-radius-sm: 8px` 与实际主力值不一致（12px 只有 11 次，8px 有 46 次）。本规范把 `--dg-radius` 重定义为 10px 并**废弃 `--dg-radius-sm`**，统一走 `--r-*`。

---

## 五、层级：固定 7 档

```css
--z-base:     0;     /* 普通文档流 */
--z-raise:    10;    /* 卡片悬停抬升、选中态 */
--z-sticky:   20;    /* 吸顶工具栏、表头 */
--z-overlay:  50;    /* 画布遮罩、拖拽指示 */
--z-dropdown: 100;   /* 下拉菜单、选择器面板 */
--z-popover:  200;   /* popover 类浮层（含节点菜单、右键菜单） */
--z-modal:    300;   /* 自定义遮罩模态（<dialog> 走 top layer，不用这个） */
--z-toast:    400;   /* 提示条（已改 popover，实际在 top layer） */
```

**禁止**：任何 `z-index` 裸数字。现有 21 种值里，**1500** 必须查明来源并归到档位。

**为什么档位这么密**：项目里 `<dialog>` 用 `showModal()` 走 top layer，普通层的 z-index 再大也压不过它 —— 所以普通层只需要 7 档就够，多出来的都是历史误用。

---

## 六、颜色：只用 token，禁止裸值

### 6.1 语义色（皮肤无关，由 `theme.tsx` 逐皮肤注入）

| token | 用途 |
|---|---|
| `--app-bg` | 页面底 |
| `--top-bg` | 顶栏 |
| `--card-bg` | 卡片 |
| `--media-bg` | 媒体容器（恒深，跨主题不变） |
| `--elevated-bg` | 抬起层：下拉、面板 |
| `--soft-bg` | 柔和填充：选中态底色、输入框 |
| `--hover-bg` | 悬停底色 |
| `--border` / `--border-strong` / `--control-border` | 三级边框 |
| `--text` / `--text-strong` / `--muted` / `--faint` | 四级文字 |
| `--placeholder` | 占位文字 |
| `--accent` / `--accent-text` | 主色及其上的文字色 |
| `--dg-ok` / `--dg-danger` / `--dg-warn` / `--dg-info` / `--dg-violet` | 状态色 |

### 6.2 恒深区域**例外条款**

画布节点卡、素材预览舞台、导演台缩略图这些**跨主题保持深色**的容器，允许固定浅灰文字（`#cfd6e2` / `#8fa2b8` / `#9ec0ff`），因为 `--muted` 在亮色皮肤下是深蓝灰，压在深底上读不清。**这类值必须在注释里写明「恒深底，不跟主题翻转」**，且同一个值只能出现在一处定义里。

### 6.3 明确禁止

- `#fff` 与 `#ffffff` 与 `#FFF` 三种写法并存 → 统一用 `var(--text-strong)` 或 `white`
- 19 种深灰手取值 → 全部映射到 `--app-bg/--card-bg/--elevated-bg/--soft-bg/--hover-bg`
- `rgba(0,0,0,.4)` 与 `rgba(0, 0, 0, 0.4)` 混合写法 → 统一无空格
- 新增颜色必须先加 token，再引用；token 命名走 `--用途-层级`

### 6.4 投影与描边环：五档 + 三个环 + 两个光晕

原先 32 处 `box-shadow` 各写各的（`0 12px 30px` / `0 16px 40px` / `0 22px 55px` …），
值连续但没体系，同一层的东西有的飘有的沉。收成五档后，**「哪个更靠前」由选哪档决定**，
不再靠手调数值。

| token | 用途 | 暗色值 |
|---|---|---|
| `--dg-shadow-rest` | 贴地：小徽标、选中的 tab | `0 1px 4px rgba(0,0,0,.3)` |
| `--dg-shadow-raised` | 小浮起：图标按钮、小菜单、气泡 | `0 6px 18px rgba(0,0,0,.34)` |
| `--dg-shadow-pop` | 浮层：下拉、右键菜单、popover | `0 16px 40px rgba(0,0,0,.42)` |
| `--dg-shadow-lift` | 最高：底栏、composer、素材预览 | `0 22px 56px rgba(0,0,0,.5)` |
| `--dg-shadow-edge` | 吸顶表头的极扁投影（负扩散 10px 压成一条线） | `0 6px 12px -10px rgba(0,0,0,.7)` |
| `--shadow-float` | 三层精修版，给带边框的对话框 | 见 `styles.css` |

**四档投影跟主题**（`html[data-theme="light"]` 覆盖成低透明度的暖墨）—— 亮色底是浅的，
同一组黑投影压上去会糊成一片灰雾。`--dg-shadow-edge` 也跟。

**三个环与两个光晕不跟主题**，它们用 `box-shadow` 实现是为了**不占布局**（`border` 会撑动尺寸），
且只出现在画布的深色区：

| token | 用途 |
|---|---|
| `--dg-ring-focus` | 焦点环、选中卡片的 1px 描边（`0 0 0 2px`） |
| `--dg-ring-soft` | 按钮悬停外扩（`0 0 0 3px`） |
| `--dg-ring-wide` | 连接手柄悬停，范围要更大（`0 0 0 6px`） |
| `--dg-ring-danger` | 校验失败的红色环 |
| `--dg-ring-inset` | 代码块的内描边（`inset 0 0 0 1px`） |
| `--dg-glow-accent` | 就绪态的青光（`0 0 18px`） |
| `--dg-glow-sky` | logo 底光（`0 3px 14px`） |

**审计 `SHADOW_SCALE`**：投影必须用 token。放行三类 —— 它们借 `box-shadow` 实现但根本不是投影：
`inset` 开头的描边环、`0 0` 开头的无偏移环/光晕、`currentColor` 跟着元素色走的发光
（进度环六种配色要跟着变，写死就废了）。

**混合写法的坑**：选中节点卡是「环用 token + 投影裸值」，审计不能看整串有没有 `var(`
就放行 —— 必须**逐层判**。同理切层不能用 `/, (?![^(]*\))/` 那种正则，
它的前瞻只看得了一层括号，遇到 `color-mix(in oklab, …)` 会在括号内的逗号处误切，
把合法的「环 + 光晕」判成含投影。要写状态机。

---

## 七、控件契约

### 7.1 尺寸

| 元素 | 高度 | 圆角 | 内边距 |
|---|---|---|---|
| 图标按钮 | 26px | `--r-sm` | — |
| 文字按钮 | 28px | `--r-md` | `0 var(--sp-5)` |
| 输入框 / 选择器 | 32px | `--r-md` | `0 var(--sp-5)` |
| 主按钮 | 30px | `--r-md` | `0 var(--sp-6)` |
| 列表行 | 32px | — | `var(--sp-3) var(--sp-4)` |

现有 height 频次：30px(12) / 28px(10) / 26px(8) / 20px(8) / 34px(7) / 24px(7) —— 上面这张表就是按它定的。

**输入框/选择器为什么是 32 而不是 28**：2026-11-19 用 `probe-controls2.mjs` 量了十二个面板的渲染高度，
表单控件实测有 **19.5 / 20 / 24.5 / 25 / 26 / 28 / 29 / 30 / 32 / 33 / 34 / 37 十二种高度** ——
因为 `.workspace-page :is(input, select, textarea)` 只管底色和描边，从没给过字号和高度，
`select` 全靠浏览器 UA 默认撑（16px 字号、20px 高），跟旁边 32px 的按钮并排像缺了一截。
现在给了基线：`block-size: 32px; padding-inline: var(--sp-5); font-size: var(--fs-md)`。
用 `:where()` 写所以它是**默认值不是硬规定** —— 筛选条 28、设置行 28 这些显式写了 height 的紧凑场景照旧优先。
定 32 而不是 28，是因为全站绝大多数输入框/按钮本来就在 32（`dg-input`、`dg-picker-trigger`、面板工具条），
把少数拉到 32 的改动量最小、视觉最稳；28 留给密集工具条。

**这个范围由 `scripts/ui-audit.mjs` 的 `CONTROL_SIZE` 守着**：只查 24–48px 之间、
且选择器一看就是控件（元素名，或类名带 `btn` / `button` / `chip` / `toggle` /
`icon` / `close` / `sort`）的 `height` / `block-size` / `min-height` / `min-block-size`。
更小的是图标与分隔线，更大的是媒体区与面板。明确不是控件的写进脚本里的
`CONTROL_SIZE_EXCEPTIONS`，每条带理由。

**这个检查只看声明值，不管实际渲染高度** —— 靠 `padding` 撑出来的按钮抓不到
（比如 `.settings-mode-row button` 没写 `height`，实际 34px）。要判渲染值用探针量。

**顶栏不在这个表里**。实际 `.topbar`（及相关骨架条）是 54px，由「里面的控件高度 +
上下内边距」推出来，不是拍出来的一个数 —— 详见第九节布局骨架。

「分段选择器」也**不按这张表**：它要同时放图标与文字，靠 `padding: 8px 14px` 撑到
约 34px。这类控件按「一组等高的按钮」自定，不要硬塞进 26/28/30。

**触屏**：`@media (pointer: coarse)` 下所有可点区域最小 44px（已有 `--dg-target-size`，保持）。

### 7.2 状态

| 状态 | 视觉 |
|---|---|
| 悬停 | 底色 → `--hover-bg`（按钮）/ `--elevated-bg`（列表行） |
| 聚焦 | 键盘焦点才画环：`outline: 2px solid var(--accent); outline-offset: 2px`（全局兜底在 `styles.css` 的 `:where(button, a, summary, [tabindex], input, select, textarea):focus-visible`）；组件自定义时一律写 `:focus-visible`，**不许 `outline: none` 而不给替代** |
| 选中/激活 | `background: var(--soft-bg)` + `color: var(--text-strong)`；强制配色下补 `outline: 2px solid Highlight`（已在 17 处落地） |
| 禁用 | `opacity: .5` + `cursor: not-allowed`，**不要改字号或尺寸** |
| 危险 | 文字 `var(--dg-danger)`；实心按钮 `background: var(--dg-danger); color: #10202a` |

**选中态禁止改 `border-width` / `padding` / `font-weight`** —— 会撑动布局。加边框用 `outline` 或 `inset box-shadow`。

**焦点环三条细则**（2026-11-19 逐面板实测补齐）：

1. **只写 `:focus-visible`，不写 `:focus`**。鼠标点按钮不该亮环；用 `:focus` 会让「点一下」也出现键盘环。唯一例外是程序化聚焦的哨兵元素（`#dg-assets-end`）。
2. **环要画在真正接收焦点的元素上**。复合控件里内层 input 常是 `outline: none`，环画在容器 —— 用 `.wrap:has(input:focus-visible)`；写成 `.wrap:focus-visible` 是死代码（div 永远不聚焦）。自定义选择器本身是 `<button>`，靠全局兜底即可，不要给外层 div 加规则。
3. **offset 统一 2px**。滚动容器（`overflow: auto`）外扩环会被裁，用 `outline-offset: -2px` 内缩；行内极小输入（节点标题、参数输入）用 1px。

### 7.3 图标

统一 `lucide-react`，禁止混用其他图标库。尺寸**只允许偶数档**：

| 档 | 用途 |
|---|---|
| **10px** | 极密小图标（列表行的行内动作、节点卡角标） |
| **12px** | 行内（正文里跟着一句话） |
| **14px** | 按钮内（工具条、面板按钮的常规图标） |
| **16px** | 中等（工具栏主按钮、分段控件） |
| **18px** | 区块标题左侧 |
| **20px** | 大一号（对话框标题、页头） |
| **24px** | 空态图标 |
| **28 / 32 / 36 / 40 / 44px** | 装饰性插图（节点空态、logo、引导页） |

**为什么要偶数**：奇数档与比它大 1px 的偶数档在屏幕上几乎看不出差别，
历史上 13px（107 处）与 14px（84 处）并存、11 与 12 并存、15 与 14 并存 ——
差 1px 看不出，但一致性就是这么丢的。已全部归到相邻偶数档（166 处）。

**例外**：`<Background size={1}>` 是 React Flow 的点阵圆点直径，不是图标。

判据已进审计（`ICON_SIZE`）：扫所有 `.tsx` 的 `size={N}`，奇数即报。

### 7.4 焦点流转（浮层 / 对话框 / 就地子视图）

焦点环解决「看得见」，这一节解决「走到哪」——键盘用户不进面板、关完掉回 body，
环画得再对也没用。四条硬规矩：

1. **打开必须进面板**：`<dialog>.showModal()` 由浏览器把焦点送进第一个控件（`Modal` 的
   `focusFirstInside` 只是补 `[data-autofocus]` 与全 disabled 的兜底）。**原生 popover 不会**，
   所以 `role="dialog"` 的 popover 要在 `showPopover()` 之后手动聚焦面板内第一个可聚焦控件
   （`TaskQueue` 的 `toggle()` 就是这么做的；`usePopoverMenu` 走 `focusSelector`）。
2. **关闭必须归还**：原生 dialog 自动还到打开前的元素；只有「点面板内部按钮关闭、按钮随面板
   一起卸载、焦点掉到 body」这一种才要自己接管 —— 判据是 `document.activeElement === document.body`
   且原元素 `isConnected`，`Modal` / `usePopoverMenu` / `TaskQueue` 都按这个写。**别无条件抢焦点**
   （用户点去了别的可聚焦元素，抢回来反而错）。
3. **就地子视图（确认层）自成一跳**：像 `TaskQueue` 的「取消本次 / 重新开始」确认、在列表上方
   就地插入时，出现就把焦点放到它的第一个动作（「返回列表」），收起后还给**打开它的那颗按钮**
   —— 用 `onClick={(event) => { confirmOrigin.current = event.currentTarget; … }}` 记录来源，
   不要只 `setConfirm(null)` 就完事，按钮还在、焦点却落到 body。
4. **一次 Esc 只关一层**：叠加的对话框（回收站 Modal → 清空确认）必须逐层退出，且每层退出后
   焦点回到下一层的触发控件。实测路径：`AssetManager.tsx` 回收站 Modal 的「清空回收站」→
   `useConfirm` 的 `dg-confirm`。

复合控件同理：环和焦点都在**真正接收焦点的元素**上（`button.composer-select`，不是外层 div）。

验收探针：`E:\Daguahub\.uicheck\probe-focus-flow.mjs`（任务队列开/关/键盘开）、
`probe-nested-flow.mjs`（回收站 Modal → 确认 → 逐层 Esc）、`probe-queue-confirm.mjs`（就地确认层）。
**必须用 CDP 可信输入**（`Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`）：脚本里
`el.click()` 不产生 user activation，Chrome 会把同批 close watcher 归组，一次 Esc 关掉两层 ——
那是探针造出来的假 bug，别照着改代码。

---

## 八、动效

时长只有三档，全部走 token（定义在 `styles.css` 的 `:root`）：

| token | 值 | 用在哪 |
|---|---|---|
| `--dur-fast` | 120ms | 悬停、按下、颜色/边框变化、小图标旋转 |
| `--dur-base` | 160ms | 常规过渡（位移、透明度、阴影）、菜单入场 |
| `--dur-slow` | 240ms | 浮层/面板/对话框进出、尺寸（宽度、行高）变化 |

曲线：常规用 `ease`；弹簧式位移用 `var(--dg-spring)`；入场 `ease-out`、退场 `ease-in`。

**写法**：`transition: background var(--dur-fast) ease, transform var(--dur-base) ease;`
多属性声明里逐项给 token，**不写裸数值**，也不写 `0.16s` 这种秒数（统一 ms 语义、由 token 承载）。

**禁止**：
- 裸时长数字（`120ms` / `.15s` / `240ms`）—— 审计项 `BARE_DURATION` 会拦，只允许出现在 `:root` 的 token 定义里。
- 超过 240ms 的过渡（拖沓）。
- `prefers-reduced-motion: reduce` 下必须给终值：位移/缩放/入场动画一律关掉或直接落终态（现有 reduce 块若干处，新增动效要同步加进去）；**颜色与透明度淡变可以保留** —— 它们不是位移，不属于「运动」。

> 2026-11-19 之前这里写的是「悬停 120 / 展开 160 / 对话框 110」，但代码里实际混着 110/120/140/150/160/170/180/200/220/240/250 十一种数值、ms 与 s 两种单位，表也就成了摆设。现在改成三档 token 并加了 `BARE_DURATION` 审计，实测八面板 computed 时长只剩 `0s / 0.12s / 0.16s / 0.24s` 四种。

---

## 九、布局骨架

```
┌─────────────────────────────────────────────┐
│ 顶栏 54px（banner）                          │
├──────────┬──────────────────────────────────┤
│ 侧栏      │ 工作区                            │
│ 178px     │  main                             │
│ 分组导航  │  ┌ 页头（h1 + 说明 + 操作）      │
│          │  ├ 工具栏（搜索 + 筛选 + 视图）   │
│          │  └ 内容（滚动容器）              │
└──────────┴──────────────────────────────────┘
```

- **主导航侧栏 178px**（`.workspace-nav`），窄屏 142px / 116px 两档收窄。
  **别和 `--dg-rail: 256px` 混了** —— 那个是创作台内部「阶段列表」那一栏，两回事。
  本节此前把两者写成同一个数、还写了 220px，三个数都对不上，已按实际值改正。
- 顶栏 54px = 里面最高控件（30px 的 pill / 主按钮）+ 上下各 12px。**它是推出来的，
  不是拍的数** —— 所以第七节的控件尺寸表里不列它
- 工作区页头与工具栏之间 `var(--sp-6)`；内容区左右 `var(--sp-8)`
- 任何滚动容器必须有 `scrollbar-color: var(--dg-scrollbar-thumb) var(--dg-scrollbar-track)`

---

## 十、无障碍硬性要求（已落地的，不许回退）

1. **焦点可见**：所有可聚焦元素必须有可见焦点环（`outline` 或 `box-shadow`）。自定义控件不许 `outline: none` 而不给替代。
2. **标题序列**：每页恰好一个 `h1`，不许跳级，侧栏分组标题用 `span` 不用 `h2`。
3. **landmark 有名**：`<search>` / `<aside>` / 多个 `<nav>` 必须有 `aria-label`。
4. **选中态不只靠颜色**：强制配色下补 `outline: 2px solid Highlight`。
5. **文字对比度**：正文 ≥4.5:1，大字 ≥3:1。用 `--faint` 的地方多半不达标，**优先用 `--muted`**。
6. **reduced-motion**：新增任何 transition/animation 必须进 reduce 块。
7. **焦点流转**：浮层/对话框打开进面板、关闭还原处、子视图自成跳、一次 Esc 只关一层（见 7.4）。

---

## 十一、怎么执行

### 11.1 审计脚本

```bash
node daguahub/scripts/ui-audit.mjs
```

输出十二类违规（脚本 `ORDER` 数组的顺序）：

| 类别 | 查什么 |
|---|---|
| `HALF_PX_FONT` | 非整像素字号（0.5313rem 这类） |
| `PX_FONT` | 直接写 `font-size: 13px` 这类 px 字号 |
| `OFF_SCALE` | 不在档位上的 font-size / gap / padding / margin / radius |
| `BARE_Z` | 裸 z-index（必须用 `--z-*`） |
| `BARE_COLOR` | 颜色字面量（`HUE_ALLOW` 色系与 `COLOR_ALLOW` 白名单外） |
| `BARE_RADIUS` | 单值像素圆角没走 `--r-*`（多值形状如气泡尾巴豁免） |
| `BARE_DURATION` | 动效时长没走 `--dur-*`（infinite 循环动画与 reduce 块除外） |
| `BARE_WEIGHT` | 字重不在 400 / 500 / 600 / 700 四档（650 这类会被合成成 700） |
| `TOGGLE_SHIFT` | 选中态（`.is-active` / `[aria-pressed]` 等）改了 border-width / padding / font-weight |
| `CONTROL_SIZE` | 控件高度不在 {26, 28, 30, 32, 44} 里（只查 24–48px、选择器像控件的） |
| `SHADOW_SCALE` | 裸投影（必须用 `--dg-shadow-*` / `--dg-ring-*` / `--dg-glow-*`） |
| `ICON_SIZE` | `size={N}` 不是偶数档（`<Background>` 例外） |

**静态审计查不到「渲染高度」** —— 靠 padding 撑出来的按钮它看不见。那部分用
`E:\Daguahub\.uicheck\probe-controls2.mjs` 逐面板量真实 `getBoundingClientRect().height`，
把不在契约档上的逐个拉回来。每批改完跑一次，看 `select` / `input` 的高度是不是都落在 28/32。

**静态审计也查不到「焦点环被 `outline: none` 压掉」** —— 类选择器特异性 (0,1,0) 会压过全局 `:where()` 兜底 (0)。
`.node-title-input`、`.composer-textarea`、`.composer-input`、`.add-menu-search input`、`.daguahub-group-title`、
`.skill-plaza-search input`、`.workspace-page :is(input, select, textarea):focus` 都曾如此（键盘聚焦零反馈）。
用 `E:\Daguahub\.uicheck\probe-focus-ring*.mjs` 逐面板读焦点元素的 `outline-width` / `outline-color`，
应统一为 `2px` + `--accent`（容器环读容器的 `outline`）。

**每次提交前跑一遍，违规数不许增加。**

### 11.2 改造顺序

按「影响面 × 视觉收益」排：

1. **字号**（36 处半像素 + 零散值）—— 收益最直接，读数会立刻整
2. **圆角**（16 → 5 档）—— 卡片/按钮的「同一类长得不一样」最刺眼
3. **间距**（gap 15 → 9 档）—— 节奏感
4. **颜色**（19 种深灰 → 6 个 token）—— 工作量最大，放最后
5. **z-index**（21 → 7 档）—— 顺手做

### 11.3 验收方式

每改一个面板：**CDP 截图 + 审计脚本复跑 + 逐条对照本文档**。禁止「应该没问题」。

---

## 附：本规范不覆盖的东西

- 七个皮肤的**具体色值**（由 `theme.tsx` 决定，规范只管「用哪个 token」）
- 画布内节点的**业务布局**（节点尺寸由数据决定）
- 第三方组件的**内部样式**（`@xyflow/react` 等，只在必要时覆盖）
