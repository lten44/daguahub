import { useRef, useState } from "react";
import { gridRegions, imageBlob, type GridRegion } from "./mediaReuse";
import { Modal } from "./ui/Modal";
import { ErrorText } from "./ui/ErrorText";

export function GridSplitDialog({ url, onClose, onApply }: {
  url: string; onClose: () => void; onApply: (blob: Blob, region: GridRegion, rows: number, columns: number) => Promise<void>;
}) {
  const image = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [rows, setRows] = useState(2); const [columns, setColumns] = useState(2);
  const [busy, setBusy] = useState(false); const [completed, setCompleted] = useState(0); const [error, setError] = useState("");
  const process = async () => {
    setError(""); setBusy(true); let done = completed;
    try {
      if (!image.current || !size.width) throw new Error("图片尚未加载。");
      const regions = gridRegions(size.width, size.height, rows, columns);
      for (const region of regions.slice(completed)) {
        const canvas = document.createElement("canvas"); canvas.width = region.width; canvas.height = region.height;
        const context = canvas.getContext("2d"); if (!context) throw new Error("浏览器无法处理图片。");
        context.drawImage(image.current, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
        await onApply(await imageBlob(canvas), region, rows, columns); setCompleted(++done);
      }
    } catch (cause) { setError(`已添加 ${done} 张，剩余未完成：${cause instanceof Error ? cause.message : String(cause)}`); }
    finally { setBusy(false); }
  };
  return <Modal open onClose={onClose} label="宫格拆分" className="media-reuse-modal" canClose={!busy}>
    <section className="media-reuse-dialog">
      <header><h3>宫格拆分</h3><button disabled={busy} onClick={onClose} data-autofocus>关闭</button></header>
      <p>保留原图，按从左到右、从上到下的顺序另存图片并加入画布。</p>
      <div className="media-reuse-fields">
        <label>行数<input aria-label="拆分行数" type="number" min={1} max={6} step={1} value={rows} disabled={busy || completed > 0} onChange={event => setRows(Number(event.target.value))} /></label>
        <label>列数<input aria-label="拆分列数" type="number" min={1} max={6} step={1} value={columns} disabled={busy || completed > 0} onChange={event => setColumns(Number(event.target.value))} /></label>
      </div>
      <div className="media-grid-preview">
        <img ref={image} src={url} alt="拆分原图" crossOrigin="anonymous" onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} onError={() => setError("原图加载失败，请检查素材是否还在。")} />
        {Number.isInteger(rows) && Number.isInteger(columns) && rows >= 1 && rows <= 6 && columns >= 1 && columns <= 6 &&
          <div className="media-grid-overlay" style={{ gridTemplateColumns: `repeat(${columns},1fr)`, gridTemplateRows: `repeat(${rows},1fr)` }}>
            {Array.from({ length: rows * columns }, (_, i) => <span key={i}>{i + 1}</span>)}</div>}
      </div>
      <p>{size.width}×{size.height} · {rows}行×{columns}列；已添加 {completed} 张</p>
      {error && <ErrorText message={error} urgent />}
      {completed === rows * columns && completed > 0 ? <p role="status">全部图片已保存并加入画布。</p> :
        <button className="media-reuse-primary" disabled={busy || !size.width} onClick={() => void process()}>{busy ? "正在保存并添加…" : completed ? "继续处理剩余图片" : "拆分并加入画布"}</button>}
    </section>
  </Modal>;
}
