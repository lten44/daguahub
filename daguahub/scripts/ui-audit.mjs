#!/usr/bin/env node
/**
 * UI 规范审计 —— 对照 docs/UI规范.md 检查裸值。
 *
 * 用法：
 *   node scripts/ui-audit.mjs            只看汇总
 *   node scripts/ui-audit.mjs --detail   列出每一条
 *   node scripts/ui-audit.mjs --strict   有违规就退出码 1（可用在提交前钩子）
 *
 * 检查十二类：
 *   BARE_COLOR    颜色字面量（不在白名单里的十六进制/rgb）
 *   BARE_RADIUS   单值像素圆角没走 --r-* token（多值形状如气泡尾巴豁免）
 *   HALF_PX_FONT  非整像素字号（0.5313rem 这类）
 *   OFF_SCALE     不在规范档位上的 font-size / gap / padding / border-radius
 *   BARE_Z        裸 z-index 数字
 *   PX_FONT       字号用了 px（应改用 rem，否则 200% 缩放下不动）
 *   BARE_DURATION 动效时长没走 --dur-* token（循环等待动画豁免）
 *   BARE_WEIGHT   字重不在 400/500/600/700 四档
 *   TOGGLE_SHIFT  选中态改 border-width / padding / font-weight（会把行撑高，鼠标扫过整排跳）
 *   CONTROL_SIZE  控件声明高度不在 26/28/30/32/44 档
 *   SHADOW_SCALE  阴影字面量不在档位
 *   ICON_SIZE     图标尺寸不在偶数档
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../apps/web/src/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const DETAIL = process.argv.includes("--detail");
const STRICT = process.argv.includes("--strict");

const STYLE_FILES = [
  // 阶段77 第4步：styles.css 按域拆成五个连续切片，清单要跟着走。
  // 漏一条不是「问题变少」，而是该类检查静默失效（合计会假性下降）。
  "styles/foundation.css",
  "styles/composer.css",
  "styles/overlays.css",
  "styles/asset-manager.css",
  "styles/dark-tokens.css",
  "director.css",
  "directorProjects.css",
  "directorFlow.css",
  "taskQueue.css",
];

// 规范档位（rem → px 便于比对）
const FONT_OK_PX = new Set([9, 10, 11, 12, 13, 14, 20]);
const SPACE_OK_PX = new Set([0, 1, 2, 4, 6, 8, 10, 12, 16, 24, 32, 44]);
const RADIUS_OK_PX = new Set([0, 6, 8, 10, 14, 999]);
const Z_OK = new Set([0, 10, 20, 50, 100, 200, 300, 400]);

// 颜色白名单：恒深区域 / 皮肤定义 / 图标与遮罩里的固定值。
// 这些地方用语义变量会读不清（亮色皮肤下 --muted 是深蓝灰，压在恒深底上不可见），
// 规范第六节 6.2 有例外条款。
const COLOR_ALLOW = new Set([
  "#cfd6e2", "#8fa2b8", "#9ec0ff", "#6b7f95", "#dfeeff", "#e4eaf3", "#08131a", "#062a33",
  "#10202a", "#0a0f14", "#050505", "#101215", "#0c0f14", "#1e1e1e", "#232323", "#0b0f12",
  "#fff", "#ffffff", "#000", "#0000", "transparent", "currentcolor", "inherit",
  "#6ee7ff",
]);

/**
 * 画布自己的那套色板：青（选中/连线）、粉（危险）、琥珀（警告）、
 * emerald / sky / violet（状态）。
 *
 * 这些不是「忘了用 token」，而是画布恒深区域的一层独立视觉语言 ——
 * 光晕、描边、选中态用 `rgba(103,232,249,.06)` 这种带透明度的同族色，
 * 主题里不可能有对应的语义变量（十四套皮肤 × 无限透明度）。
 * 逐个列白名单不现实，按色系放行。
 */
const HUE_ALLOW = [
  /^rgba?\(\s*103,\s*232,\s*249/,   // 画布青（--dg-deep-accent 同族）
  /^rgba?\(\s*56,\s*189,\s*248/,    // sky
  /^rgba?\(\s*91,\s*140,\s*255/,    // brand 蓝
  /^rgba?\(\s*244,\s*63,\s*94/,     // rose 危险
  /^rgba?\(\s*251,\s*113,\s*133/,   // rose 粉浅
  /^rgba?\(\s*251,\s*191,\s*36/,    // amber 警告
  /^rgba?\(\s*245,\s*158,\s*11/,    // amber 深
  /^rgba?\(\s*16,\s*185,\s*129/,    // emerald
  /^rgba?\(\s*52,\s*211,\s*153/,    // emerald 浅
  /^rgba?\(\s*139,\s*92,\s*246/,    // violet
  /^rgba?\(\s*56,\s*217,\s*255/,    // 画布青（另一支）
  /^rgba?\(\s*125,\s*211,\s*252/,   // sky 浅
  /^rgba?\(\s*14,\s*165,\s*233/,    // sky 深
  /^rgba?\(\s*2,\s*132,\s*199/,     // sky 更深
  /^rgba?\(\s*110,\s*231,\s*255/,   // #6ee7ff 画布青（节点卡光晕）
];

const hueAllowed = (value) => HUE_ALLOW.some((re) => re.test(value));

// 阴影与内阴影里允许半透明黑/白字面量。
// 理由：阴影要表达的是「这个物体离底有多远」，同一套皮肤下深浅档位是连续调出来的；
// 十四套皮肤各配一套阴影只会互相打架，而且换个主题阴影变浅反而失真。
// 这不是「没还的债」，是「本来就该是死值」—— 所以显式放行，而不是假装它不存在。
const SHADOW_PROPS = new Set(["box-shadow", "text-shadow", "filter", "backdrop-filter"]);
// 阴影里允许任意半透明色：rgba(...) 与 #rrggbbaa 两种写法都认。
const isShadowScrim = (prop, value) =>
  SHADOW_PROPS.has(prop) && (/, ?(0?\.\d+|0|1)\)$/.test(value) || /^#[0-9a-f]{4}$|^#[0-9a-f]{8}$/.test(value));

// 把 box-shadow 的多层值按顶层逗号切开。
// 不能用 /,(?![^(]*\))/ —— 那个前瞻只看得了一层括号，
// 遇到 color-mix(in oklab, var(--x) 22%, transparent) 会在括号内的逗号处误切，
// 于是把本来合法的「环 + 光晕」判成含投影。
const splitShadowLayers = (value) => {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of value) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
};

const toPx = (v) => {
  const s = String(v).trim();
  let m = s.match(/^(-?[\d.]+)rem$/);
  if (m) return parseFloat(m[1]) * 16;
  m = s.match(/^(-?[\d.]+)px$/);
  if (m) return parseFloat(m[1]);
  return null;
};

const findings = [];
const add = (kind, file, line, decl, value) =>
  findings.push({ kind, file, line, decl, value: String(value).trim() });

/**
 * 往上回溯找到当前声明所属的选择器。
 * 逐行扫的时候手里只有「这一行」，但判断选中态必须知道选择器 ——
 * 从当前行往上数花括号，数到比当前行更深的那一层，那一行的 `{` 前面就是选择器。
 */
function selectorAt(lines, index) {
  let depth = 0;
  for (let i = index; i >= 0 && index - i < 40; i--) {
    const text = lines[i];
    for (let c = text.length - 1; c >= 0; c--) {
      if (text[c] === "}") depth++;
      else if (text[c] === "{") {
        if (depth === 0) return text.slice(0, c).trim();
        depth--;
      }
    }
  }
  return "";
}

/**
 * 当前行是不是落在 prefers-reduced-motion 分支里。
 * 那里的 animation-duration 是「故意放慢」，与「转场太拖沓」是两回事。
 */
function inReducedMotion(lines, index) {
  let depth = 0;
  for (let i = index; i >= 0 && index - i < 60; i--) {
    const text = lines[i];
    for (let c = text.length - 1; c >= 0; c--) {
      if (text[c] === "}") depth++;
      else if (text[c] === "{") {
        if (depth === 0) {
          // 碰到一层块的边界：这一层可能是 @media，也可能只是普通规则，
          // 不管是不是都要继续往外找 —— 缩进嵌套好几层时外层才是 @media。
          if (/prefers-reduced-motion/.test(text)) return true;
        } else depth--;
      }
    }
  }
  return false;
}

// 选中态：规范禁止在这些选择器里改 border-width / padding / font-weight ——
// 一改就把行撑高或撑宽，鼠标扫过去整排元素跟着跳。
const STATE_RE = /\.(is-active|is-selected|is-current|is-checked|is-open)\b|\[aria-(pressed|selected|current|checked)=/;

// 规范：动效不超过 240ms。转场与「一直转」的等待动画分开看 ——
// 转圈/呼吸/桌宠浮动是 infinite 循环，单轮时长 1~4 秒是正常的，
// 那条上限管的是「点一下要等它慢慢淡入」这类拖沓。
// 动效时长上限：token 化之后只剩 --dur-slow = 240ms 一个上限，超过就是设计错了。
const MOTION_LIMIT_MS = 240;
// 字重只收这四档；650 这类半档会被系统字体合成成 700，跨平台不一致。
const WEIGHT_OK = new Set(["400", "500", "600", "700"]);

// --- 控件尺寸契约（规范第七节）---
// 图标按钮 26 / 文字按钮与输入框 28 / 主按钮 30 / 列表行 32 / 顶栏 44。
// 只查 24–48 这个区间：更小的是图标、圆点、分隔线，更大的是媒体区、面板、空态，
// 它们不是「控件」，拿控件档去套只会满屏误报。
const CONTROL_OK_PX = new Set([26, 28, 30, 32, 44]);
const CONTROL_MIN_PX = 24;
const CONTROL_MAX_PX = 48;
// 明确不是控件的：写清理由，下一个人不用再判断一遍。
const CONTROL_SIZE_EXCEPTIONS = [
  [".node-footer", "节点卡页脚的行高，不是控件"],
  [".node-result", "节点卡媒体区的最小高度"],
  [".asset-row-thumb", "列表缩略图，尺寸由图片比例决定"],
  [".asset-preview-nav", "预览翻页钮，压在图上要小"],
  [".daguahub-group-head", "画布分组标题栏"],
  [".canvas-empty-board", "空态占位板"],
  [".canvas-empty-btn", "空态大按钮，比常规主按钮大一档是有意的"],
  [".settings-about img", "logo 图"],
  [".theme-skin-swatch", "皮肤色块，尺寸跟着色板走"],
  [".settings-skin-swatch", "同上"],
  [".asset-row-btn", "资产列表行内的次级按钮，尺寸跟 32px 行高绑定"],
  [".dg-picker-opt-icon", "素材选择项的缩略图占位，44×33 跟同行 <img> 对齐，不是按钮"],
];

function scanStyleFile(name) {
  const path = join(ROOT, name);
  let src;
  try {
    src = readFileSync(path, "utf8");
  } catch {
    return;
  }
  // 去注释但保留行号：把注释内容替换成等长空白
  src = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const lines = src.split("\n");

  // 取一个声明的完整值 —— 有些写法是 `box-shadow:` 换行后才是值（styles.css:2174 那条
  // 「环 + 投影」就是），逐行正则只拿到空串，于是整条静默跳过。往后拼到分号为止。
  const readDeclValue = (startIndex, propPattern) => {
    let text = lines[startIndex];
    const at = text.search(propPattern);
    if (at < 0) return null;
    let value = text.slice(at).replace(propPattern, "");
    let j = startIndex;
    while (!/[;}]/.test(value) && j + 1 < lines.length && j - startIndex < 8) {
      j += 1;
      value += " " + lines[j];
    }
    return value.split(/[;}]/)[0].trim();
  };

  let inRoot = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ln = i + 1;

    // 跟踪是否在 :root / [data-theme] 这类 token 定义块里（那里允许任意色值）
    if (/^\s*(:root|html\[data-theme[^\]]*\]|@media)/.test(line) || /^\s*\.[\w-]+\s*\{\s*$/.test(line)) {
      // 简化：只要这一行有 --xxx: 就当 token 定义
    }
    const isTokenDef = /^\s*--[\w-]+\s*:/.test(line);
    if (isTokenDef) continue;

    for (const m of line.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
      const raw = m[1].trim();
      if (/var\(/.test(raw) || /^inherit|^unset|^initial/.test(raw)) continue;
      const px = toPx(raw);
      if (px === null) continue;
      if (/px$/.test(raw)) {
        add("PX_FONT", name, ln, "font-size", raw);
      } else if (!FONT_OK_PX.has(px)) {
        // 半像素判断不能用「乘 2 是不是整数」——源文件写的是 0.6563rem 这种四舍五入过的值，
        // ×16 得到 10.5008，浮点永远不会正好落整。改看小数部分是否接近 .5。
        const frac = Math.abs(px - Math.floor(px));
        const isHalf = Math.abs(frac - 0.5) < 0.01;
        add(isHalf ? "HALF_PX_FONT" : "OFF_SCALE", name, ln, "font-size", raw);
      }
    }

    for (const m of line.matchAll(/(border-radius\s*:\s*)([^;}]+)/g)) {
      const raw = m[2].trim();
      if (/var\(|%|inherit/.test(raw)) continue;
      // BARE_RADIUS：单值像素圆角必须走 --r-* token（6/8/10/14/999 都在档位上，
      // 静态 OFF_SCALE 查不出来，所以单列一类防回归）。多值（气泡尾巴 10px 10px 2px 10px、
      // 页签顶角 14px 14px 0 0）是形状语义，不套 token，豁免。
      if (/^\d+px(\s+!important)?$/.test(raw) && RADIUS_OK_PX.has(toPx(raw))) {
        add("BARE_RADIUS", name, ln, "border-radius", raw);
      }
      for (const part of raw.split(/\s+/)) {
        const px = toPx(part);
        if (px !== null && !RADIUS_OK_PX.has(px)) add("OFF_SCALE", name, ln, "border-radius", raw);
      }
    }

    for (const m of line.matchAll(/(?:^|[\s;{])(gap|row-gap|column-gap)\s*:\s*([^;}]+)/g)) {
      const raw = m[2].trim();
      if (/var\(|inherit|auto|normal/.test(raw)) continue;
      for (const part of raw.split(/\s+/)) {
        const px = toPx(part);
        if (px !== null && !SPACE_OK_PX.has(px)) add("OFF_SCALE", name, ln, m[1], raw);
      }
    }

    for (const m of line.matchAll(/(?:^|[\s;{])(padding(?:-[a-z]+)?)\s*:\s*([^;}]+)/g)) {
      const raw = m[2].trim();
      if (/var\(|inherit|auto|calc\(|env\(/.test(raw)) continue;
      const parts = raw.split(/\s+/).filter(Boolean);
      if (parts.length === 0) continue;
      for (const part of parts) {
        const px = toPx(part);
        if (px !== null && !SPACE_OK_PX.has(px)) add("OFF_SCALE", name, ln, m[1], raw);
      }
    }

    // margin 系：间距节奏的一半。padding 批做完了 margin 一直没查，
    // 43 条非档位值散在五个样式表里（1/3/5/7/13/14/18/20/22px），全靠手找。
    for (const m of line.matchAll(/(?:^|[\s;{])(margin(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?)\s*:\s*([^;}]+)/g)) {
      const raw = m[2].trim();
      // 负 margin 是有意的负向视觉补偿（吸边、居中偏移），不按档位判
      if (/var\(|inherit|auto|calc\(|env\(/.test(raw) || raw.startsWith("-") || /\s-\d/.test(raw)) continue;
      for (const part of raw.split(/\s+/).filter(Boolean)) {
        const px = toPx(part);
        if (px !== null && !SPACE_OK_PX.has(px)) add("OFF_SCALE", name, ln, m[1], raw);
      }
    }

    for (const m of line.matchAll(/z-index\s*:\s*(-?[\d]+)/g)) {
      const n = Number(m[1]);
      if (!Z_OK.has(n)) add("BARE_Z", name, ln, "z-index", n);
    }

    // 颜色字面量：按真实属性名报，否则明细里全是 "color:"，分不出是
    // background 还是 border —— 分批处理时根本不知道改的是哪一类。
    for (const decl of line.matchAll(/([-\w]+)\s*:\s*([^;}]+)/g)) {
      const prop = decl[1];
      if (/^--/.test(prop)) continue;
      const body = decl[2];
      for (const m of body.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        const v = m[0].toLowerCase();
        if (isShadowScrim(prop, v)) continue;
        if (COLOR_ALLOW.has(v) || hueAllowed(v)) continue;
        add("BARE_COLOR", name, ln, prop, v);
      }
      for (const m of body.matchAll(/rgba?\([^)]+\)/g)) {
        const v = m[0].replace(/\s+/g, " ").toLowerCase();
        if (isShadowScrim(prop, v)) continue;
        // 纯黑/纯白半透明遮罩算白名单（阴影、backdrop）
        if (/^rgba?\(0, 0, 0[,\/]/.test(v) || /^rgba?\(255, 255, 255[,\/]/.test(v)) continue;
        if (COLOR_ALLOW.has(v) || hueAllowed(v)) continue;
        add("BARE_COLOR", name, ln, prop, v);
      }
    }

    // --- 动效时长必须走 token（--dur-fast / --dur-base / --dur-slow）---
    // 以前只查「超过 240ms」，结果 110/120/140/150/160/170/180/200/220/240/250 十一种
    // 时长混着写也没人管。现在一律要求 var()，数值只允许出现在 :root 的 token 定义里。
    if (!inReducedMotion(lines, i)) {
      for (const m of line.matchAll(/(?:^|[\s;{])(transition|transition-duration|animation|animation-duration)\s*:\s*([^;}]+)/g)) {
        const raw = m[2].trim();
        if (m[1].startsWith("animation") && /infinite/.test(raw)) continue;
        for (const t of raw.matchAll(/([\d.]+)(ms|s)\b/g)) {
          add("BARE_DURATION", name, ln, m[1], `${t[0]} (${raw.slice(0, 44)})`);
        }
      }
    }

    // --- 字重只允许 400 / 500 / 600 / 700 ---
    // 650 这类半档在系统字体上会被合成成 700，Windows/Chromium 表现不一致。
    for (const m of line.matchAll(/(?:^|[\s;{])font-weight\s*:\s*([^;}]+)/g)) {
      const raw = m[1].trim().toLowerCase();
      if (/^(normal|bold|bolder|lighter|inherit|initial|unset|var\(|calc\()/.test(raw)) continue;
      if (!WEIGHT_OK.has(raw)) add("BARE_WEIGHT", name, ln, "font-weight", raw);
    }

    // --- 选中态不许撑动布局 ---
    if (/(?:^|[\s;{])(border(?:-[a-z]+)?-width|padding(?:-[a-z]+)?|font-weight)\s*:/.test(line)) {
      const sel = selectorAt(lines, i);
      if (STATE_RE.test(sel)) add("TOGGLE_SHIFT", name, ln, sel.slice(-48), line.trim().slice(0, 60));
    }

    // --- 控件高度落在契约档上 ---
    for (const m of line.matchAll(/(?:^|[\s;{])(height|block-size|min-height|min-block-size)\s*:\s*([^;}]+)/g)) {
      const raw = m[2].trim();
      if (/var\(|%|calc\(|clamp\(|min\(|max\(|auto|inherit|fit-content|min-content|max-content|dvh|vh|rem|em/.test(raw)) continue;
      const px = toPx(raw);
      if (px === null || px < CONTROL_MIN_PX || px > CONTROL_MAX_PX) continue;
      if (CONTROL_OK_PX.has(px)) continue;
      const sel = selectorAt(lines, i);
      // 只认「一看就是控件」的选择器：元素名、或者类名里带这些词尾。
      // 放宽到 -close / -sort / -icon 是因为同性质的东西（任务面板那几个 24px 的
      // 小图标按钮）当初没统一，光认 *btn 会漏掉一半。
      if (!/\b(button|input|select|textarea)\b|\b[\w-]*(?:btn|button|chip|toggle|icon|close|sort)\b/.test(sel)) continue;
      if (CONTROL_SIZE_EXCEPTIONS.some(([prefix]) => sel.includes(prefix))) continue;
      add("CONTROL_SIZE", name, ln, m[1], `${px}px ${sel.replace(/\s+/g, " ").slice(-46)}`);
    }

    // --- 投影必须用档位 token ---
    // 32 处裸投影原先各写各的（0 12px 30px / 0 16px 40px / 0 22px 55px …），
    // 值连续但没体系，同一层的东西有的飘有的沉。收成四档后「哪个更靠前」由选哪档决定。
    // 放行三类 —— 它们借 box-shadow 实现但根本不是投影：
    //   inset 开头的描边环、0 0 开头的无偏移环/光晕、currentColor 跟着元素色走的发光。
    // 用 readDeclValue 取完整值，否则多行写法（值在下一行）会被静默跳过。
    if (/(?:^|[\s;{])box-shadow\s*:/.test(line)) {
      const raw = readDeclValue(i, /(?:^|[\s;{])box-shadow\s*:\s*/);
      if (raw && !/^(none|0)$/i.test(raw)) {
        // 逐层判，不能看整串有没有 var( —— 「环用 token、投影还是裸值」这种混合写法
        // 整串带 var()，一刀切放行就把投影漏掉了。
        const project = splitShadowLayers(raw).filter((l) => {
          if (/inset/i.test(l)) return false;
          if (/^\s*0\s+0\s/.test(l)) return false;
          if (/currentColor/i.test(l)) return false;
          return !/var\(--/.test(l);
        });
        if (project.length) add("SHADOW_SCALE", name, ln, "box-shadow", raw.replace(/\s+/g, " ").slice(0, 70));
      }
    }
  }
}

for (const f of STYLE_FILES) scanStyleFile(f);

// TSX 里的 Tailwind 任意值字号（text-[13px] 这类）
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(tsx|ts)$/.test(name) && !/\.test\./.test(name)) scanTsx(p);
  }
}

// 图标尺寸：lucide 的 size={N} 只允许偶数档。
// 历史上 13 与 14 并存（107 处 vs 84 处）、11 与 12 并存、15 与 14 并存 —— 差 1px
// 看不出差别，但一致性就是这么丢的。奇数档在批处理里全归到了相邻偶数档。
const ICON_OK = new Set([10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44]);
// <Background size={1}> 是 React Flow 的点阵圆点直径，不是图标
const ICON_TAG_EXCEPTIONS = new Set(["Background", "MiniMap"]);

function scanTsx(path) {
  const src = readFileSync(path, "utf8");
  const rel = relative(ROOT, path).replace(/\\/g, "/");
  for (const m of src.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
    add("PX_FONT", rel, 0, "className", m[0]);
  }
  for (const m of src.matchAll(/text-\[(\d+(?:\.\d+)?)rem\]/g)) {
    const px = parseFloat(m[1]) * 16;
    if (!FONT_OK_PX.has(px)) add("OFF_SCALE", rel, 0, "className", m[0]);
  }
  for (const m of src.matchAll(/size=\{(\d+)\}/g)) {
    const px = Number(m[1]);
    if (ICON_OK.has(px)) continue;
    // 往前看这个 size 属于哪个组件：取最近的「<Name ...」开标签
    const before = src.slice(Math.max(0, m.index - 240), m.index);
    const tags = [...before.matchAll(/<([A-Z][\w.]*)/g)];
    const tag = tags.length ? tags[tags.length - 1][1] : "";
    if (ICON_TAG_EXCEPTIONS.has(tag)) continue;
    add("ICON_SIZE", rel, 0, `<${tag || "?"}>`, m[0]);
  }
}

walk(ROOT);

// 汇总
const byKind = {};
for (const f of findings) byKind[f.kind] = (byKind[f.kind] || 0) + 1;

const ORDER = ["HALF_PX_FONT", "PX_FONT", "OFF_SCALE", "BARE_Z", "BARE_COLOR", "BARE_RADIUS", "BARE_DURATION", "BARE_WEIGHT", "TOGGLE_SHIFT", "CONTROL_SIZE", "SHADOW_SCALE", "ICON_SIZE"];
console.log("=== UI 规范审计 ===");
console.log(`扫描：${STYLE_FILES.length} 个样式表 + 全部 tsx/ts`);
console.log("");
for (const k of ORDER) {
  const n = byKind[k] || 0;
  console.log(`  ${k.padEnd(14)} ${String(n).padStart(5)}`);
}
console.log(`  ${"合计".padEnd(13)} ${String(findings.length).padStart(5)}`);

if (DETAIL) {
  for (const k of ORDER) {
    const rows = findings.filter((f) => f.kind === k);
    if (!rows.length) continue;
    console.log(`\n--- ${k} (${rows.length}) ---`);
    for (const r of rows) {
      console.log(`${r.file}:${r.line}  ${r.decl}: ${r.value}`);
    }
  }
}

if (STRICT && findings.length > 0) process.exit(1);
