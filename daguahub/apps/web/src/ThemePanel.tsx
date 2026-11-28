import { WorkspacePage } from "./WorkspacePage";
import { Moon, Sun } from "lucide-react";
import { accentOptions, useTheme } from "./theme";

export function ThemePanel({ onClose }: { onClose: () => void }) {
  const { mode, accent, density, setMode, setAccent, setDensity } = useTheme();

  return (
    <WorkspacePage title="外观" subtitle="画布与卡片配色，仅保存在本机" onClose={onClose}>
      <div
        className="theme-panel"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="theme-panel-head">
          <div>
            <div className="theme-panel-title">外观</div>
            <div className="theme-panel-sub">画布与卡片配色，仅保存在本机</div>
          </div>
          <div className="theme-mode-toggle">
            {/* 这两颗只有图标。title 只是鼠标悬停时的提示，屏幕阅读器不保证读它，
                所以另给 aria-label；aria-pressed 让「现在是哪个」能读出来 ——
                光考 .is-active 换边框颜色，听的人不知道当前选了谁。 */}
            <button
              type="button"
              className={mode === "dark" ? "is-active" : ""}
              title="深色"
              aria-label="深色"
              aria-pressed={mode === "dark"}
              onClick={(event) =>
                setMode("dark", {
                  x: event.clientX,
                  y: event.clientY,
                })
              }
            >
              <Moon size={14} />
            </button>
            <button
              type="button"
              className={mode === "light" ? "is-active" : ""}
              title="浅色"
              aria-label="浅色"
              aria-pressed={mode === "light"}
              onClick={(event) =>
                setMode("light", {
                  x: event.clientX,
                  y: event.clientY,
                })
              }
            >
              <Sun size={14} />
            </button>
          </div>
        </div>

        <div className="theme-panel-label">主色</div>
        <div className="theme-accent-grid">
          {accentOptions.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`theme-accent ${accent === item.id ? "is-active" : ""}`}
              aria-pressed={accent === item.id}
              onClick={() => setAccent(item.id)}
            >
              <span className="theme-accent-swatch" style={{ background: item.swatch }} />
              <span>{item.name}</span>
            </button>
          ))}
        </div>

        <div className="theme-panel-label">界面密度</div>
        <div className="theme-mode-toggle">
          <button
            type="button"
            className={density === "comfortable" ? "is-active" : ""}
            aria-pressed={density === "comfortable"}
            onClick={() => setDensity("comfortable")}
          >
            舒适
          </button>
          <button
            type="button"
            className={density === "compact" ? "is-active" : ""}
            aria-pressed={density === "compact"}
            onClick={() => setDensity("compact")}
          >
            紧凑
          </button>
        </div>
      </div>
    </WorkspacePage>
  );
}
