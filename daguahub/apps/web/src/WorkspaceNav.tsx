import { Home, Boxes, Download, Film, FolderOpen, Info, LayoutGrid, LayoutTemplate, Library, Scissors, Settings } from "lucide-react";

export type WorkspaceEntry = "home" | "production" | "pipeline" | "canvas" | "director" | "workbench" | "editor" | "studio" | "board" | "episodes" | "templates" | "catalog" | "resources" | "assets" | "assetHub" | "modelCenter" | "voices" | "agent" | "skills" | "prompts" | "extensions" | "config" | "theme" | "settings" | "about" | "cleanup";

// 阶段 S37 动线收敛：导航只留「一条创作动线 + 三个库 + 系统」。
// - 制作台把剧本 / 分集 / 分镜板 / 导演台 / 资产定妆 / 配音 / 出片收进同一条动线，
//   原来的 pipeline、workbench、studio、board、episodes、director、assetHub、voices 不再占导航主位，
//   但全部保留为深链（?panel=...），老链接与文档里的入口仍然可用。
// - 剪辑台保留独立入口：出片之后回头改片子是高频动作，不该每次先进制作台。
const groups: { title: string; items: { id: WorkspaceEntry; label: string; icon: typeof Boxes; detail?: string }[] }[] = [
  { title: "创作", items: [
    { id: "home", label: "我的项目", detail: "一条动线从这里开始", icon: Home },
    { id: "production", label: "制作台", detail: "剧本 · 分镜 · 资产 · 配音 · 出片", icon: Film },
    { id: "editor", label: "剪辑台", detail: "时间线 · 字幕 · 出片", icon: Scissors },
    { id: "canvas", label: "自由画布", detail: "单张生成 · 随手拼", icon: LayoutGrid },
  ] },
  { title: "资产", items: [
    { id: "assets", label: "资产库", icon: FolderOpen },
    { id: "catalog", label: "素材中心", icon: Library },
    { id: "templates", label: "模板库", icon: LayoutTemplate },
  ] },
  { title: "模型与系统", items: [
    { id: "modelCenter", label: "模型中心", icon: Download, detail: "推荐 · 下载 · 本地复用" },
    { id: "settings", label: "设置", icon: Settings },
    { id: "about", label: "关于与开源致谢", icon: Info },
  ] },
];
export const WORKSPACE_LABELS: Record<string, string> = {
  ...Object.fromEntries(groups.flatMap(group => group.items.map(item => [item.id, item.label]))),
  // 这些视图不在左侧导航里（从制作台内部进入或纯深链），但同样需要文档标题。
  // 阶段74：提示词 / 技能与扩展也从导航移除——后台自行调用，深链保留
  // （短剧 finish 步的「去技能与扩展」、旧 ?panel=prompts|skills 链接不受影响）。
  prompts: "提示词",
  skills: "技能与扩展",
  pipeline: "创作流水线 · 旧版",
  workbench: "短剧创作台 · 旧版",
  studio: "短剧创作台 · 流水线",
  board: "短剧创作台 · 分镜板",
  episodes: "短剧创作台 · 分集",
  director: "导演台",
  assetHub: "资产定妆",
  voices: "音频工作台",
  agent: "Agent 助手",
  resources: "模型中心（旧）",
  extensions: "扩展中心",
  config: "画布配置",
  theme: "外观",
  cleanup: "释放显存",
};
export function WorkspaceNav({ active, settingsNew, onSelect }: { active: string; settingsNew: boolean; onSelect: (entry: WorkspaceEntry) => void }) {
  return <nav className="workspace-nav" aria-label="工作台功能菜单">{groups.map(group => <div className="workspace-group" key={group.title}>
    {/* 这里原来是 <section aria-label>：有名字的 section 会自动成为 region landmark，
        侧栏四个分组因此各占一个 —— 读屏用 landmark 跳转时会看到四条只装了几个按钮的
        小区块，真正该跳的是下面的 main 和各个面板。
        标题也从 <h2> 改成了 span：侧栏在 DOM 里排在 <h1> 之前，用 h2 会让整个页面的
        标题序列以「2 创作 / 2 资产 / 2 资源 / 2 系统 / 1 面板名」开始，层级是倒的；而且这四个词
        会跟真正的面板标题混在同一个标题列表里，读屏用标题跳转时反而被干扰。
        分组靠 nav 的 aria-label 和这个 span 的视觉层级就够了。 */}
    <span className="workspace-group-title">{group.title}</span>{group.items.map(item => <button key={item.id} type="button" aria-label={item.label} aria-current={active === item.id ? "page" : undefined}
      className={active === item.id ? "is-active" : ""} onClick={() => onSelect(item.id)}>
      <item.icon size={18} /><span>{item.label}{item.detail && <small>{item.detail}</small>}</span>{item.id === "settings" && settingsNew && <i aria-label="有新设置" />}
    </button>)}
  </div>)}</nav>;
}
