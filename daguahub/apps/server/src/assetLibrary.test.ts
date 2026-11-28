import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, link } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { syncAssetLibrary, removeAssetLibraryLinks } from "./assetLibrary.js";

it("reuses previous hard links, adds new assets and preserves user files and repeated opens", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "dagua-library-"));
  try {
    const library = path.join(root, "library"); await mkdir(library);
    const source = path.join(root, "原片.mp4"); await writeFile(source, "original bytes");
    await link(source, path.join(library, "生成-001-old-name.mp4"));
    await writeFile(path.join(library, "用户备注.txt"), "preserve user content");
    const added = path.join(root, "added.png"); await writeFile(added, "new bytes");
    const sources = [{ source: "generate" as const, relativePath: "原片.mp4", sourcePath: source },
      { source: "upload" as const, relativePath: "other/added.png", sourcePath: added }];
    expect(await syncAssetLibrary(library, sources)).toEqual({ total: 2, linked: 2, failures: [] });
    expect(await syncAssetLibrary(library, sources.reverse())).toEqual({ total: 2, linked: 2, failures: [] });
    expect(await readdir(library)).toHaveLength(3);
    expect(await readFile(path.join(library, "用户备注.txt"), "utf8")).toBe("preserve user content");
    expect(await readFile(source, "utf8")).toBe("original bytes");
    const missing = await syncAssetLibrary(library, [{ source: "upload", relativePath: "gone.png", sourcePath: path.join(root, "missing") }]);
    expect(missing.linked).toBe(0); expect(missing.failures).toHaveLength(1);
    await removeAssetLibraryLinks(library, source);
    expect(await readdir(library)).toHaveLength(2);
    expect(await readFile(path.join(library, "用户备注.txt"), "utf8")).toBe("preserve user content");
    expect(await readFile(source, "utf8")).toBe("original bytes");
    expect((await syncAssetLibrary(library, sources)).linked).toBe(2);
  } finally {
    if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("dagua-library-")) throw new Error("Unsafe fixture path");
    await rm(root, { recursive: true, force: true });
  }
});
