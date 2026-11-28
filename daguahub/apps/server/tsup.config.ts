import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  clean: true,
  noExternal: [/^@daguahub\//],
  // apps/shared/path-layout.cjs 是全仓共用的布局表，它内部 require("node:path")。
  // 打进 ESM bundle 后 esbuild 的 __require shim 会抛 "Dynamic require of \"path\" is not supported"，
  // 所以每个产物文件顶部先建一个真实 require。缺了它 dev 5173 直接起不来（2026-11-24 实测）。
  banner: {
    js: 'import { createRequire as __daguahubCreateRequire } from "node:module"; const require = __daguahubCreateRequire(import.meta.url);',
  },
});
