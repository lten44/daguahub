import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, link, stat, unlink } from "node:fs/promises";
import path from "node:path";

export interface LibrarySource { source: "generate" | "upload"; relativePath: string; sourcePath: string }
/** Add hard links without deleting the library directory or files placed there by the user. */
export async function syncAssetLibrary(directory: string, sources: LibrarySource[]) {
  await mkdir(directory, { recursive: true });
  const root = await lstat(directory);
  if (root.isSymbolicLink() || !root.isDirectory()) throw new Error("Asset library must be a local directory");
  const identities = new Set<string>();
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = await stat(path.join(directory, entry.name), { bigint: true });
    if (file.ino > 0n) identities.add(`${file.dev}:${file.ino}`);
  }
  let linked = 0;
  const failures: { name: string; reason: string }[] = [];
  for (const source of sources) {
    try {
      const original = await stat(source.sourcePath, { bigint: true });
      if (!original.isFile()) throw new Error("Not a file");
      const identity = `${original.dev}:${original.ino}`;
      if (original.ino > 0n && identities.has(identity)) { linked++; continue; }
      const name = source.relativePath.replace(/[\\/<>:"|?*\u0000-\u001f]/g, "_").slice(-140);
      const key = createHash("sha256").update(source.relativePath).digest("hex").slice(0, 12);
      await link(source.sourcePath, path.join(directory, `${source.source === "generate" ? "生成" : "上传"}-${key}-${name}`));
      if (original.ino > 0n) identities.add(identity);
      linked++;
    } catch (error) {
      failures.push({ name: source.relativePath, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { total: sources.length, linked, failures };
}

/** Remove only hard links to a specific source; never remove the user's directory or unrelated files. */
export async function removeAssetLibraryLinks(directory: string, sourcePath: string) {
  const source = await stat(sourcePath, { bigint: true });
  if (source.ino <= 0n) throw new Error("Cannot identify asset hard links safely");
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  const root = await lstat(directory);
  if (root.isSymbolicLink() || !root.isDirectory()) throw new Error("Asset library must be a local directory");
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const target = path.join(directory, entry.name);
    const file = await lstat(target, { bigint: true });
    if (file.isFile() && file.ino === source.ino && file.dev === source.dev) await unlink(target);
  }
}
