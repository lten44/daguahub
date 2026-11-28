#!/usr/bin/env node
/**
 * 把 models/ComfyUI 按 resources/manifest.json 的分组整理成可直接上传网盘的目录。
 *
 * 默认用硬链接（同一块盘瞬间完成、不额外占空间）；跨盘或非 NTFS 自动回退为复制。
 *
 * 用法：
 *   node tools/pack-models.mjs                 # 输出到 dist-models/Daguahub-Models
 *   node tools/pack-models.mjs --out D:\pack   # 指定输出目录
 *   node tools/pack-models.mjs --copy          # 强制复制（给另一块盘用）
 *   node tools/pack-models.mjs --optional      # 连 optional-full-h3 一起整理（+68 GB）
 *
 * 产物结构（层级必须和 ComfyUI 一致，解压后整目录盖回 models/ComfyUI 即可）：
 *   Daguahub-Models/
 *     h3-core/diffusion_models/xxx.safetensors
 *     h3-lora/loras/H3/xxx.safetensors
 *     README-网盘包.md
 *     清单.json
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const repoRoot = path.resolve(import.meta.dirname, "..");
const manifestPath = path.join(repoRoot, "resources", "manifest.json");
const outRoot = path.resolve(value("out", path.join(repoRoot, "dist-models", "Daguahub-Models")));
const forceCopy = flag("copy");
const includeOptional = flag("optional");

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const groups = manifest.modelGroups ?? [];
if (!groups.length) {
  console.error("manifest 里没有 modelGroups，先运行资源中心刷新一次或检查 resources/manifest.json");
  process.exit(1);
}

const gb = (bytes) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;
const summary = [];
let linked = 0;
let copied = 0;
let missing = 0;
let skipped = 0;
let totalBytes = 0;

function place(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) {
    fs.rmSync(target, { force: true });
  }
  if (!forceCopy) {
    try {
      fs.linkSync(source, target);
      linked += 1;
      return "link";
    } catch {
      // 跨盘或文件系统不支持硬链接，回退复制
    }
  }
  fs.copyFileSync(source, target);
  copied += 1;
  return "copy";
}

for (const group of groups) {
  if (group.id === "optional-full-h3" && !includeOptional) {
    skipped += group.files.length;
    summary.push({ group: group.id, name: group.name, files: 0, bytes: 0, note: "已跳过（加 --optional 才整理）" });
    continue;
  }
  let files = 0;
  let bytes = 0;
  for (const file of group.files ?? []) {
    // 工作流包在仓库 resources/ 里，随源码分发，不属于模型包
    if (file.path.startsWith("resources/")) {
      skipped += 1;
      continue;
    }
    const relative = file.path.startsWith("models/ComfyUI/")
      ? file.path.slice("models/ComfyUI/".length)
      : file.path;
    const source = path.join(repoRoot, "models", "ComfyUI", relative);
    if (!fs.existsSync(source)) {
      missing += 1;
      console.log(`  缺件 ${group.id}: ${relative}`);
      continue;
    }
    const target = path.join(outRoot, group.id, relative);
    place(source, target);
    const size = fs.statSync(source).size;
    files += 1;
    bytes += size;
    totalBytes += size;
  }
  summary.push({ group: group.id, name: group.name, files, bytes });
}

const report = {
  generatedAt: new Date().toISOString(),
  source: "resources/manifest.json",
  layout: "把每个分组目录里的内容盖回 models/ComfyUI/ 对应位置",
  groups: summary,
  totalFiles: summary.reduce((sum, item) => sum + item.files, 0),
  totalBytes,
  skippedFiles: skipped,
  missingFiles: missing,
  transfer: { hardlink: linked, copy: copied },
};
fs.writeFileSync(path.join(outRoot, "清单.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");

const readme = `# Daguahub 模型包

这个目录由 \`tools/pack-models.mjs\` 从 \`resources/manifest.json\` 生成。

## 怎么用

1. 把 **每个分组目录里的内容** 盖回工作台的 \`models/ComfyUI/\` 下，保持层级不变：

\`\`\`text
h3-core/diffusion_models/x.safetensors  ->  models/ComfyUI/diffusion_models/x.safetensors
h3-lora/loras/H3/x.safetensors          ->  models/ComfyUI/loras/H3/x.safetensors
\`\`\`

2. 打开工作台 → 左导航 **资源中心** → 点「重新检查」，每个文件应显示「已就位」且大小一致。

## 分组说明

| 分组 | 文件数 | 体积 | 说明 |
| --- | --- | --- | --- |
${summary
  .map(
    (item) =>
      `| \`${item.group}\` | ${item.files} | ${item.bytes ? gb(item.bytes) : "—"} | ${item.name}${item.note ? `（${item.note}）` : ""} |`,
  )
  .join("\n")}

合计：${report.totalFiles} 个文件，${gb(totalBytes)}。

## 没有网盘怎么办

工作台的资源中心里，每个文件都带 HuggingFace 与魔塔 ModelScope 的页面链接，可以自己下载。完整清单见仓库根目录 \`MODELS.md\`。

## 注意

- 只放权重，不要改文件名或子目录名——工作流按固定文件名加载。
- 各组许可证不同（MiniMax H3 Community License / Apache-2.0 等），转发前请保留上游许可证说明。
- 下载中断留下的 \`.part\` / \`.incomplete\` 要删掉，否则资源中心会报「大小不符」。
`;
fs.writeFileSync(path.join(outRoot, "README-网盘包.md"), readme, "utf8");

console.log(`输出目录：${outRoot}`);
for (const item of summary) {
  console.log(`  ${item.group.padEnd(20)} ${String(item.files).padStart(2)} 个  ${item.bytes ? gb(item.bytes) : "—"}${item.note ? `  ${item.note}` : ""}`);
}
console.log(
  `合计 ${report.totalFiles} 个文件 / ${gb(totalBytes)}；硬链接 ${linked}、复制 ${copied}、缺件 ${missing}、跳过 ${skipped}`,
);
if (missing) {
  console.log("缺件是本地本来就没有的，不影响打包其余内容；资源中心里能查到下载链接。");
}
