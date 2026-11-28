import { expect, it } from "vitest";
import type { CastMember, DirectorShot } from "./director.js";
import { directorBlockingForShot } from "./directorBlocking.js";

const cast: CastMember[] = [
  { id: "linxia", name: "林夏", description: "年轻女性", images: [] },
  { id: "laozhou", name: "老周", description: "面馆老板", images: [] },
];
const shot: DirectorShot = { index: 1, duration: 5, characters: ["linxia", "laozhou"], dialogue: "林夏：周叔，今天有长寿面吗？" };

it("makes two speaking characters face each other with a shared eyeline", () => {
  const text = directorBlockingForShot(shot, cast);
  expect(text).toContain("林夏 is on screen-left");
  expect(text).toContain("老周 is on screen-right");
  expect(text).toContain("facing each other");
  expect(text).toContain("same eye level");
  expect(text).toContain("Only 林夏 speaks");
  expect(text).toContain("老周 looks at 林夏's eyes");
});

it("never leaves a solo speaker staring into the lens when the partner is off camera", () => {
  const text = directorBlockingForShot({ ...shot, characters: ["linxia"] }, cast);
  expect(text).toContain("off-screen partner");
  expect(text).toContain("do not look straight into the camera lens");
});

it("keeps a multi-character silent shot as one group, not a front-facing lineup", () => {
  const text = directorBlockingForShot({ ...shot, dialogue: "", promptVideo: "两人一起看向门口" }, cast);
  expect(text).toContain("Group staging");
  expect(text).toContain("Do not line them up side by side facing the camera");
});
