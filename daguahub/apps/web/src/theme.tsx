import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

// system = 不存值、跟随操作系统。存的是「意图」，落地的明暗另算（见 resolvedMode）。
export type ThemeMode = "dark" | "light" | "system";
export type ProgressSkinId =
  | "cyan"
  | "violet"
  | "aurora"
  | "lava"
  | "pulse"
  | "ice";
export type SkinId =
  | "graphite"
  | "sand"
  | "mist"
  | "forest"
  | "cream"
  | "angel"
  | "bluefish";
export type AccentId = "cyan" | "amber" | "violet";
export type DensityId = "comfortable" | "compact";
export const ACCENT_SKIN: Record<AccentId, SkinId> = { cyan: "graphite", amber: "sand", violet: "mist" };
export const accentOptions: { id: AccentId; name: string; swatch: string }[] = [
  { id: "cyan", name: "\u9752", swatch: "#4bb3c9" },
  { id: "amber", name: "\u6696\u6a59", swatch: "#d08a4a" },
  { id: "violet", name: "\u7d2b", swatch: "#8b7bd8" },
];

export interface ThemePalette {
  appBg: string;
  topBg: string;
  cardBg: string;
  mediaBg: string;
  elevatedBg: string;
  softBg: string;
  hoverBg: string;
  border: string;
  borderStrong: string;
  /** 表单控件轮廓：WCAG 1.4.11 非文本对比 ≥3:1；分隔线仍用 border，不跟着变亮。 */
  controlBorder: string;
  text: string;
  textStrong: string;
  muted: string;
  faint: string;
  accent: string;
  accentText: string;
  canvasBg: string;
  grid: string;
  edge: string;
  selection: string;
  placeholder: string;
  cardText: string;
  cardMuted: string;
  cardTitle: string;
}

const darkBase: ThemePalette = {
  appBg: "#191919",
  topBg: "#1f1f1f",
  cardBg: "#232323",
  mediaBg: "#1e1e1e",
  elevatedBg: "#292929",
  softBg: "#2d2d2d",
  hoverBg: "#333333",
  border: "#3a3a3a",
  borderStrong: "#4b4b4b",
  controlBorder: "#6b6b6b",
  text: "#dedede",
  textStrong: "#f2f2f2",
  muted: "#ababab",
  /* 原 #949494：压 darkBase 自己的 elevatedBg(#292929) 有 4.8 够，但雾蓝/森林这两套
     “暗色其实偏亮”的皮肤里，elevated 是 #263346 / #24362d，faint 只剩 4.21 / 4.22，
     设置页副标题那句说明文字就到不了 4.5。取最严的（雾蓝 softBg #2b3a50、森林
     #2a3e34）需要的 #a3a3a3，其余皮肤一并满足，且仍比 muted(#ababab) 低一档。 */
  faint: "#a3a3a3",
  accent: "#67e8f9",
  accentText: "#062a33",
  canvasBg: "#191919",
  grid: "#2f2f2f",
  edge: "#9a9a9a",
  selection: "rgba(103,232,249,.14)",
  placeholder: "#a3a3a3",
  cardText: "#dedede",
  cardMuted: "#9b9b9b",
  cardTitle: "#cfcfcf",
};

const lightBase: ThemePalette = {
  appBg: "#f3f1eb",
  topBg: "#faf9f6",
  cardBg: "#fbfaf7",
  mediaBg: "#eeeae2",
  elevatedBg: "#ffffff",
  softBg: "#ece9e2",
  hoverBg: "#e0dcd3",
  border: "#d6d3ca",
  borderStrong: "#b8b3a7",
  controlBorder: "#8a857e",
  text: "#292524",
  textStrong: "#171513",
  /* 浅色底上原来的 muted(#78716c)=3.5:1、faint(#a8a29e)=2.0:1 都不到 4.5:1，小字读不清。 */
  muted: "#5f5952",
  /* 这两个值原来都是 #6f6a64：白底 4.8:1 够，但放到 softBg（次级面板/输入框底）
     上就掉到 4.23–4.46，六个浅色皮肤里五个不过。取最严的那个（奶油 softBg #efe3d0）
     需要的 #6a6560，其余皮肤一并满足。 */
  faint: "#6a6560",
  accent: "#0f766e",
  accentText: "#ffffff",
  canvasBg: "#f3f1eb",
  grid: "rgba(68,64,60,.24)",
  edge: "#8a8479",
  selection: "rgba(15,118,110,.12)",
  placeholder: "#6a6560",
  cardText: "#292524",
  cardMuted: "#6e6863",
  cardTitle: "#57534e",
};

const skins: Record<
  SkinId,
  {
    name: string;
    description: string;
    swatch: string;
    preview?: string;
    dark: ThemePalette;
    light: ThemePalette;
  }
> = {
  graphite: {
    name: "石墨",
    description: "原生黑，低对比",
    swatch: "#232323",
    dark: darkBase,
    light: lightBase,
  },
  sand: {
    name: "暖砂",
    description: "暖灰卡片，编辑感",
    swatch: "#b98b5e",
    dark: {
      ...darkBase,
      cardBg: "#292521",
      mediaBg: "#231f1b",
      elevatedBg: "#302b26",
      softBg: "#363029",
      hoverBg: "#403930",
      border: "#4a433b",
      borderStrong: "#5d5348",
      accent: "#e8b06a",
      accentText: "#241407",
      grid: "#342d27",
      edge: "#a28d76",
      cardText: "#e8e1d7",
      cardMuted: "#b3a99c",
      cardTitle: "#ddd2c4",
    },
    light: {
      ...lightBase,
      appBg: "#f5f0e7",
      topBg: "#fbf8f2",
      cardBg: "#fffaf0",
      mediaBg: "#f1e9dc",
      softBg: "#efe6d8",
      hoverBg: "#e5d8c5",
      border: "#ddd0bd",
      borderStrong: "#c2af93",
      accent: "#945a06",
      accentText: "#ffffff",
      grid: "rgba(91,75,52,.24)",
      edge: "#9b8468",
      cardText: "#2b2117",
      cardMuted: "#746353",
      cardTitle: "#4a3826",
    },
  },
  mist: {
    name: "雾蓝",
    description: "冷调雾面，清爽",
    swatch: "#7dd3fc",
    dark: {
      ...darkBase,
      cardBg: "#1e293b",
      mediaBg: "#182333",
      elevatedBg: "#263346",
      softBg: "#2b3a50",
      hoverBg: "#35465f",
      border: "#3b4a61",
      borderStrong: "#51647e",
      accent: "#7dd3fc",
      accentText: "#082338",
      grid: "#29384c",
      edge: "#7890ad",
      cardText: "#e2e8f0",
      cardMuted: "#94a3b8",
      cardTitle: "#cbd5e1",
    },
    light: {
      ...lightBase,
      appBg: "#eef4fa",
      topBg: "#f8fbfd",
      cardBg: "#ffffff",
      mediaBg: "#e7eff7",
      softBg: "#e4ebf3",
      hoverBg: "#d5e1ec",
      border: "#c5d2df",
      borderStrong: "#a9bccf",
      accent: "#0369a1",
      accentText: "#ffffff",
      grid: "rgba(59,84,110,.22)",
      edge: "#7c93aa",
      cardText: "#1e293b",
      cardMuted: "#5c6b80",
      cardTitle: "#475569",
    },
  },
  forest: {
    name: "森林",
    description: "低饱和绿，安静",
    swatch: "#86efac",
    dark: {
      ...darkBase,
      cardBg: "#1b2a23",
      mediaBg: "#15221c",
      elevatedBg: "#24362d",
      softBg: "#2a3e34",
      hoverBg: "#334b3e",
      border: "#345144",
      borderStrong: "#476a58",
      accent: "#86efac",
      accentText: "#082116",
      grid: "#243b30",
      edge: "#78998a",
      cardText: "#e1eee6",
      cardMuted: "#9ab5a6",
      cardTitle: "#c7d8ce",
    },
    light: {
      ...lightBase,
      appBg: "#eef5f0",
      topBg: "#f8fbf9",
      cardBg: "#ffffff",
      mediaBg: "#e6efe8",
      softBg: "#e2ebe5",
      hoverBg: "#d2e0d7",
      border: "#c5d6cb",
      borderStrong: "#a8c1b1",
      accent: "#14793a",
      accentText: "#ffffff",
      grid: "rgba(63,92,75,.22)",
      edge: "#7d9688",
      cardText: "#1c2a22",
      cardMuted: "#566e61",
      cardTitle: "#405b4c",
    },
  },
  cream: {
    name: "奶油",
    description: "暖褐暗底，米色浅底",
    swatch: "#f6eddc",
    dark: {
      /* 奶油原本的暗色是「深壳 + 浅奶油卡片」（cardBg #f6eddc）+ 深色卡上墨。
         但卡片以外的文字全走 darkBase 的浅墨（--text/--muted/--faint），一旦坐到那张浅卡片上
         就变成浅色压浅色：实测 .node-title-text 1.03、.dg-card label 1.04、.dg-file-stem 1.16。
         改成暖褐暗底 + 同为深色的卡片，整套墨色统一，不再有两套底色互相打架。
         米色身份移到 light 模式（cardBg #fffaf0）与 swatch #f6eddc 上。 */
      ...darkBase,
      appBg: "#1c1813",
      topBg: "#221d17",
      cardBg: "#272119",
      mediaBg: "#211c16",
      elevatedBg: "#2c251c",
      softBg: "#342c22",
      hoverBg: "#3d3327",
      border: "#43392c",
      borderStrong: "#564836",
      controlBorder: "#71604b",
      text: "#e9dfcf",
      textStrong: "#f8f0e3",
      muted: "#c0af98",
      faint: "#ae9e87",
      placeholder: "#ae9e87",
      canvasBg: "#1c1813",
      grid: "rgba(200,170,130,.16)",
      edge: "#ae9e87",
      selection: "rgba(240,164,92,.16)",
      accent: "#f0a45c",
      accentText: "#2b1a06",
      cardText: "#e9dfcf",
      cardMuted: "#bfae96",
      cardTitle: "#f4ecdf",
    },
    light: {
      ...lightBase,
      appBg: "#f7f1e5",
      topBg: "#fdfaf4",
      cardBg: "#fffaf0",
      mediaBg: "#f2e7d5",
      softBg: "#efe3d0",
      hoverBg: "#e5d5bd",
      border: "#ddcfb9",
      borderStrong: "#c4ae90",
      accent: "#a64c08",
      accentText: "#ffffff",
      grid: "rgba(96,75,47,.22)",
      edge: "#a58c6c",
      cardText: "#1c1c1c",
      cardMuted: "#4a4a4a",
      cardTitle: "#1c1c1c",
    },
  },
  angel: {
    name: "星夜",
    description: "深蓝夜色，微光",
    swatch: "#c4b5fd",
    dark: {
      ...darkBase,
      cardBg: "#151d2c",
      mediaBg: "#101724",
      elevatedBg: "#1e2940",
      softBg: "#24314b",
      hoverBg: "#2d3d5a",
      border: "#3b4a63",
      borderStrong: "#526787",
      accent: "#c4b5fd",
      accentText: "#1b1230",
      grid: "#23314b",
      edge: "#8293b5",
      cardText: "#f7f2e6",
      cardMuted: "#b7ad99",
      cardTitle: "#e8d3a3",
    },
    light: {
      ...lightBase,
      appBg: "#f5f2ea",
      topBg: "#fcfaf5",
      cardBg: "#fffaf0",
      mediaBg: "#f1e9db",
      softBg: "#efe7d8",
      hoverBg: "#e4d7c3",
      border: "#dcc9a8",
      borderStrong: "#c3ab84",
      accent: "#7c5a2e",
      accentText: "#ffffff",
      grid: "rgba(95,80,54,.22)",
      edge: "#a28d6c",
      cardText: "#3d3022",
      cardMuted: "#77664e",
      cardTitle: "#5a4833",
    },
  },
  bluefish: {
    name: "蓝色大肥鱼",
    description: "深海蓝 · 圆润气泡",
    swatch: "linear-gradient(135deg,#0ea5e9,#22d3ee 55%,#a5f3fc)",
    preview: "/pets/dafeiyu/idle.webp",
    dark: {
      ...darkBase,
      appBg: "#061a2b",
      topBg: "#0a2238",
      cardBg: "#0d2b45",
      mediaBg: "#081f33",
      elevatedBg: "#123a5b",
      /* 原 #174a70：这张次级底（chip/输入框/次级面板）比 elevated 亮太多，
         --faint #86afc8 压上去只有 3.99、--muted #8fb8ce 4.41，小字不过 4.5。
         压到 #123e59 后 faint 4.83 / muted 5.33 / text 10.03，且仍比 elevated 深一档。 */
      softBg: "#123e59",
      hoverBg: "#17506f",
      border: "#245b7e",
      borderStrong: "#3a7fa8",
      text: "#dff5ff",
      textStrong: "#ffffff",
      muted: "#8fb8ce",
      /* 原 #5d849c：这套皮肤的 elevatedBg 是 #123a5b（比别的暗色皮肤亮不少），
         faint 压上去只有 2.94，设置页那句说明文字几乎糊在底上。提到 #86afc8 后
         elevated 5.0 / card 6.2，仍然比 muted(#8fb8ce) 暗一档。 */
      faint: "#86afc8",
      accent: "#38d9ff",
      accentText: "#04212d",
      canvasBg: "#061a2b",
      grid: "#12354a",
      edge: "#4ba9d6",
      selection: "rgba(56,217,255,.16)",
      placeholder: "#86afc8",
      cardText: "#e7f8ff",
      cardMuted: "#9ec3d6",
      cardTitle: "#c7e9f7",
    },
    light: {
      ...lightBase,
      appBg: "#e9f6ff",
      topBg: "#f7fcff",
      cardBg: "#ffffff",
      mediaBg: "#dff2ff",
      elevatedBg: "#ffffff",
      softBg: "#e2f2fc",
      hoverBg: "#cfe8f7",
      border: "#c2ddec",
      borderStrong: "#94c2dc",
      text: "#0b2a3d",
      textStrong: "#041c2b",
      /* 原 #4e7890：在白底 4.9:1 刚过线，可顶栏(soft-bg #e2f2fc)、分类条(#dbebff)
         这些浅蓝底上只剩 3.9–4.2，小字还是读不清。压到 #3f6a83 后白底 6.1、
         蓝底 5.5、最浅的蓝底也有 5.0。 */
      muted: "#3f6a83",
      /* 原来 #83a6b8 在 #f7fcff 顶栏上只有 2.51:1，说明文字读不出来。
         亮色主题的可用空间很窄：再浅一点就跌破 4.5:1，取 4.69:1。 */
      faint: "#44708a",
      /* accent 原 #0284c7：全项目 56 处当文字色用（导航选中、面包屑、链接按钮），
         落在 soft-bg #e2f2fc 上只有 3.58:1；作按钮底色配白字也只有 4.1:1。
         压到 #0369a1 后：白底 5.9、蓝底 5.0、白字按钮 6.6。 */
      accent: "#0369a1",
      accentText: "#ffffff",
      canvasBg: "#e9f6ff",
      grid: "rgba(3,105,161,.18)",
      edge: "#5a9ec1",
      selection: "rgba(2,132,199,.12)",
      placeholder: "#44708a",
      cardText: "#0b2a3d",
      cardMuted: "#44708a",
      cardTitle: "#16455f",
    },
  },
};

export const themeSkins = Object.entries(skins).map(([id, value]) => ({
  id: id as SkinId,
  ...value,
}));

export const progressSkins: { id: ProgressSkinId; name: string; color: string }[] = [
  { id: "cyan", name: "荧光青", color: "#22d3ee" },
  { id: "violet", name: "霓虹紫", color: "#a78bfa" },
  { id: "aurora", name: "极光绿", color: "#34d399" },
  { id: "lava", name: "熔岩橙", color: "#fb923c" },
  { id: "pulse", name: "脉冲粉", color: "#f0abfc" },
  { id: "ice", name: "冰蓝极简", color: "#7dd3fc" },
];

interface ThemeContextValue {
  mode: ThemeMode;
  /** mode 为 system 时按操作系统算出来的实际明暗，其余情况与 mode 相同。 */
  resolvedMode: "dark" | "light";
  skin: SkinId;
  progressSkin: ProgressSkinId;
  accent: AccentId;
  density: DensityId;
  palette: ThemePalette;
  setMode: (mode: ThemeMode, origin?: { x: number; y: number }) => void;
  setSkin: (skin: SkinId) => void;
  setProgressSkin: (skin: ProgressSkinId) => void;
  setAccent: (accent: AccentId) => void;
  setDensity: (density: DensityId) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const STORAGE_KEY = "daguahub:theme";

function loadTheme(): {
  mode: ThemeMode;
  skin: SkinId;
  progressSkin: ProgressSkinId;
  accent: AccentId;
  density: DensityId;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        mode?: ThemeMode;
        skin?: SkinId;
        progressSkin?: ProgressSkinId;
        accent?: AccentId;
        density?: DensityId;
      };
      return {
        mode:
          parsed.mode === "light"
            ? "light"
            : parsed.mode === "system"
              ? "system"
              : "dark",
        skin: parsed.skin && parsed.skin in skins ? parsed.skin : "graphite",
        progressSkin:
          parsed.progressSkin &&
          progressSkins.some((item) => item.id === parsed.progressSkin)
            ? parsed.progressSkin
            : "cyan",
        accent: parsed.accent === "amber" || parsed.accent === "violet" ? parsed.accent : "cyan",
        density: parsed.density === "compact" ? "compact" : "comfortable",
      };
    }
  } catch {
    // ignore corrupt storage
  }
  return { mode: "dark", skin: "graphite", progressSkin: "cyan", accent: "cyan", density: "comfortable" };
}

// 操作系统的明暗偏好。跟着 change 事件走，用户切系统主题时工作台立即跟上，
// 不用重新加载窗口。
function subscribeSystemDark(onChange: () => void) {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function readSystemDark() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState(loadTheme);
  const systemDark = useSyncExternalStore(subscribeSystemDark, readSystemDark, () => true);
  // mode 是用户的意图（可能是「跟随系统」），resolvedMode 才是这一刻真正要用的明暗。
  const resolvedMode: "dark" | "light" =
    value.mode === "system" ? (systemDark ? "dark" : "light") : value.mode;
  const palette = skins[value.skin][resolvedMode];

  useLayoutEffect(() => {
    const root = document.documentElement;
    // data-theme 与 color-scheme 都写解析后的实际值 —— CSS 规则和原生控件
    // （滚动条、表单控件、::placeholder）必须跟已注入的那套色板一致，
    // 写成 "system" 会让它们自己按系统再猜一次，跟色板对不上。
    root.dataset.theme = resolvedMode;
    root.dataset.skin = value.skin;
    root.dataset.accent = value.accent;
    root.dataset.density = value.density;
    root.style.colorScheme = resolvedMode;
    for (const [key, color] of Object.entries(palette)) {
      root.style.setProperty(
        `--${key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}`,
        color,
      );
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
      // ignore
    }
  }, [palette, resolvedMode, value]);

  const setMode = (mode: ThemeMode, origin?: { x: number; y: number }) => {
    if (mode === value.mode) return;
    const apply = () => setValue((current) => ({ ...current, mode }));
    if (
      !origin ||
      typeof document.startViewTransition !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      apply();
      return;
    }
    const x = origin.x;
    const y = origin.y;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    const transition = document.startViewTransition(() => {
      flushSync(apply);
    });
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 420,
            easing: "ease-in-out",
            fill: "forwards",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => undefined);
  };

  const setSkin = (skin: SkinId) => setValue((current) => ({ ...current, skin }));
  const setProgressSkin = (progressSkin: ProgressSkinId) =>
    setValue((current) => ({ ...current, progressSkin }));
  const setAccent = (accent: AccentId) =>
    setValue((current) => ({ ...current, accent, skin: ACCENT_SKIN[accent] }));
  const setDensity = (density: DensityId) => setValue((current) => ({ ...current, density }));

  const context = useMemo(
    () => ({
      mode: value.mode,
      resolvedMode,
      skin: value.skin,
      progressSkin: value.progressSkin,
      accent: value.accent,
      density: value.density,
      palette,
      setMode,
      setSkin,
      setProgressSkin,
      setAccent,
      setDensity,
    }),
    [palette, resolvedMode, value.mode, value.skin, value.progressSkin, value.accent, value.density],
  );

  return <ThemeContext.Provider value={context}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside ThemeProvider");
  return context;
}
