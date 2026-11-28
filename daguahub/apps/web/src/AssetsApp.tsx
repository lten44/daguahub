import { Image as ImageIcon } from "lucide-react";
import { AssetManager } from "./AssetManager";

export function AssetsApp() {
  return (
    <div className="asset-window">
      <header className="asset-window-header">
        <div className="asset-window-title">
          <span className="brand-mark">
            <ImageIcon size={14} />
          </span>
          <div>
            <h1>资产管理</h1>
            <small>生成结果与上传素材，统一筛选、批量删除和回收站恢复</small>
          </div>
        </div>
      </header>
      <main className="asset-window-body asset-window-body-manager">
        <AssetManager />
      </main>
    </div>
  );
}
