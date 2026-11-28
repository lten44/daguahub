/**
 * 短剧域（drama）出口。
 *
 * 四套能力各自 register，统一从这里导出：
 * - 导演运行与镜头生产：director.ts / directorMedia.ts / directorPlanning.ts / directorProjects.ts
 * - 分镜与剧本：storyboardProjects.ts / storyboardScript.ts / novelScript.ts
 * - 分镜参考视频分析：storyboardVideo.ts
 *
 * 路由前缀仍是 /api/director/* 与 /api/storyboard/*（URL 不随目录变动）。
 */
export { Director, directorConfig, registerDirector, type DirectorJobs } from "./director.js";
export {
  DirectorMedia,
  audioDuration,
  registerDirectorMedia,
  resolveLocalMedia,
  timeline,
  type MediaStorage,
} from "./directorMedia.js";
export { registerDirectorPlanning } from "./directorPlanning.js";
export { DirectorProjects, registerDirectorProjects } from "./directorProjects.js";
export { registerNovelScript, type ShortDramaPrompts } from "./novelScript.js";
export { registerStoryboardProjects, storyboardDocument } from "./storyboardProjects.js";
export { registerStoryboardScript, scriptInstructions } from "./storyboardScript.js";
export { registerStoryboardVideo, type StoryboardVideoOptions } from "./storyboardVideo.js";
