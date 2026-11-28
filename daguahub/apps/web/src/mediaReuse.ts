import type { KeyboardEvent } from "react";

export function gridRegions(width: number, height: number, rows: number, columns: number) {
  if (![width, height, rows, columns].every(Number.isSafeInteger) || width < 1 || height < 1 ||
    rows < 1 || columns < 1 || rows > 6 || columns > 6 || rows > height || columns > width)
    throw new Error("行列须为1至6的整数，且每格至少保留一个像素。");
  return Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns); const column = index % columns;
    const x = Math.floor(column * width / columns); const y = Math.floor(row * height / rows);
    return { row, column, x, y, width: Math.floor((column + 1) * width / columns) - x,
      height: Math.floor((row + 1) * height / rows) - y };
  });
}
export type GridRegion = ReturnType<typeof gridRegions>[number];
export function imageBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("图片编码失败")), "image/png"));
}


export function mediaDialogKeys(event: KeyboardEvent<HTMLElement>, busy: boolean, close: () => void) {
  event.stopPropagation();
  if (event.key === "Escape" && !busy) close();
  if (event.key !== "Tab") return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), video[controls]',
  ));
  const first = controls[0]; const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
