import { z } from "zod";
import { h3ProfileIds, directorReferenceWorkflowIds } from "@daguahub/core";

export const localDirectorUrl = z.string().max(2000).refine(url => url.startsWith("/api/assets/") || url.startsWith("/api/preview?"), "请选择本机资产");
export const directorConfig = z.object({
  width: z.number().int().min(256).max(1024).default(480), height: z.number().int().min(256).max(1024).default(864),
  fps: z.number().int().min(8).max(60).default(24), seed: z.number().int().nonnegative().default(1127),
  imageWorkflow: z.enum(directorReferenceWorkflowIds).default("qwen-standard"),
  imageEditModel: z.enum(["qwen21-edit", "moss-edit"]).optional(),
  videoWorkflow: z.enum(["h3-pika", "h3-video"]).default("h3-pika"), style: z.string().max(4000).default(""),
  h3Profile: z.enum(h3ProfileIds).optional(),
  cast: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), description: z.string(),
    images: z.array(localDirectorUrl).max(3), voice: z.string().optional() })).max(20).default([]),
  sceneImages: z.array(localDirectorUrl).max(3).default([]), continuity: z.enum(["none", "references", "motion"]).default("references"),
  audioMode: z.enum(["silent", "native"]).default("silent"),
  scenes: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), description: z.string(), images: z.array(localDirectorUrl).max(3) })).max(30).default([]),
  musicPrompt: z.string().max(4000).default(""), cues: z.array(z.object({ id: z.string().min(1),
    kind: z.enum(["dialogue", "sfx", "ambience", "music"]), shot: z.number().int().positive(), offset: z.number().nonnegative(),
    duration: z.number().positive().optional(), gain: z.number().min(0).max(2), text: z.string().max(4000).optional(),
    speaker: z.string().optional(), url: localDirectorUrl.optional(), rate: z.number().int().min(-5).max(5).optional(),
    autoSequence: z.boolean().optional(),
  })).max(500).default([]),
}).superRefine((value, ctx) => {
  if (new Set(value.scenes.map(item => item.id)).size !== value.scenes.length || new Set(value.cast.map(item => item.id)).size !== value.cast.length || new Set(value.cues.map(item => item.id)).size !== value.cues.length)
    ctx.addIssue({ code: "custom", message: "角色或声音片段编号重复" });
});
