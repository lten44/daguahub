import { expect, it } from "vitest";
import { directorConfig } from "./directorSchema.js";
it("validates adapter choices and keeps legacy projects free of a new implicit default", () => {
  expect(directorConfig.parse({})).not.toHaveProperty("h3Profile");
  expect(directorConfig.parse({ h3Profile: "lightx2v-8" }).h3Profile).toBe("lightx2v-8");
  expect(directorConfig.safeParse({ h3Profile: "arbitrary-file.safetensors" }).success).toBe(false);
});
