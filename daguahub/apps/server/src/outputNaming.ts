/** A label, never a user-controlled folder or path. Keep Chinese names useful in the asset library. */
export function outputLabel(value: string): string {
  return value.normalize("NFKC").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\.{2,}/g, "-").replace(/[.\s]+$/g, "").trim().slice(0, 80) || "未命名项目";
}
