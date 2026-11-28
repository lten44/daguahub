import { describe, expect, it } from "vitest";
import { buildVideoPrompt, fallbackBeats, keyProps, parseNovelSegments, pickVisibleAction, type NovelBeat } from "./drama/novelScript.js";

const people = [
  { name: "林夏", aliases: "", description: "二十八岁女性，黑色长发" },
  { name: "老周", aliases: "周叔", description: "五十八岁男性，面馆老板" },
];

const baseBeat: NovelBeat = {
  narrative_role: "承",
  dramatic_purpose: "推进矛盾",
  location: "",
  characters: ["林夏", "老周"],
  shotSize: "中景",
  action: "老周从柜台后抬起头，手里还攥着抹布",
  actionEn: "",
  camera: "中景，固定机位",
  dialogue: "林夏：周叔，给我煮碗面。",
  voiceover: "",
  duration_seconds: 6,
};

describe("novel continuity", () => {
  it("prefers a visible character action over an establishing sentence", () => {
    const action = pickVisibleAction([
      "凌晨一点，巷口那家小面馆还亮着一盏黄灯。",
      "老周从柜台后抬起头，手里还攥着抹布。",
    ], "", ["老周"]);
    expect(action).toContain("老周");
    expect(action).toContain("抬起头");
  });

  it("prefers an explicit character action over a boiling-pot detail", () => {
    const action = pickVisibleAction([
      "锅里的水开了，白汽漫过灶台。",
      "老周把面条捞进碗里，又卧了一个荷包蛋。",
    ], "老周应了一声，转身去后厨下面。", ["林夏", "老周"]);
    expect(action).toContain("老周");
  });

  it("collapses a multi-action paragraph into one visible action", () => {
    const action = pickVisibleAction([
      "老周擦桌子的手停住了。他弯腰从柜台底下摸出一个边角卷起的小本子，翻到最后一页。那是十年前的记账。",
    ], "", ["老周"]);
    expect(action).toContain("老周");
    expect(action).not.toContain("翻到最后一页");
    expect(action).not.toContain("十年前的记账");
  });

  it("does not repeat the previous action when another action exists", () => {
    const beats = fallbackBeats([
      { role_name: "旁白", text_content: "老周从柜台后抬起头，手里攥着抹布。" },
      { role_name: "旁白", text_content: "老周从柜台后抬起头，手里攥着抹布。" },
      { role_name: "旁白", text_content: "老周愣了一下，把抹布搭在肩上，转身去下面。" },
      { role_name: "旁白", text_content: "林夏把伞靠在门边，坐到靠窗的位置。" },
    ], 6, 2, ["林夏", "老周"]);
    expect(beats).toHaveLength(2);
    expect(beats[0].action).toContain("老周");
    expect(beats[1].action).not.toBe(beats[0].action);
  });

  it("turns a dialogue-only beat into a visible speaking action", () => {
    const beat = fallbackBeats([
      { role_name: "林夏", text_content: "周叔，给我煮碗面。" },
    ], 6, 1)[0];
    expect(beat.action).toContain("林夏");
    expect(beat.action).toContain("开口说话");
  });

  it("attributes a quote to the current speaker, not the listener after it", () => {
    const segments = parseNovelSegments(
      "林夏坐到靠窗的位置。“周叔，给我煮碗面。”老周应了一声，转身去后厨。",
      people,
    );
    const line = segments.find(item => item.text_content.includes("给我煮碗面"));
    expect(line?.role_name).toBe("林夏");
  });

  it("does not treat a listener's smile as a speech tag", () => {
    const segments = parseNovelSegments(
      "林夏看着碗里的荷包蛋。她抬头问：“周叔，你怎么知道今天是我生日？”老周笑了笑，没有回答。",
      people,
    );
    expect(segments.find(item => item.text_content.includes("你怎么知道"))?.role_name).toBe("林夏");
  });

  it("still honors explicit speech tags before and after a quote", () => {
    const before = parseNovelSegments("老周说：“你来了。”", people);
    expect(before.find(item => item.text_content.includes("你来了"))?.role_name).toBe("老周");
    const after = parseNovelSegments("“你怎么知道？”老周问。", people);
    expect(after.find(item => item.text_content.includes("你怎么知道"))?.role_name).toBe("老周");
  });

  it("writes previous-state, prop and mouth rules into the video prompt", () => {
    const prompt = buildVideoPrompt(
      baseBeat,
      6,
      [{ name: "林夏", look: "深灰针织开衫，黑色长裤" }],
      { name: "面馆内", description: "暖黄灯，靠窗木桌" },
      "林夏：周叔，给我煮碗面。",
      ["林夏", "老周"],
      "林夏推门进来，把湿伞靠在门边。",
    );
    expect(prompt).toContain("Previous shot end state");
    expect(prompt).toContain("do not repeat the previous action");
    expect(prompt).toContain("Only 林夏 moves their lips");
    expect(prompt).toContain("碗");
    expect(prompt).toContain("No cuts, no montage");
  });

  it("keeps every mouth closed when only narration is present", () => {
    const prompt = buildVideoPrompt(
      { ...baseBeat, dialogue: "", action: "后厨的锅冒着白汽" },
      6,
      [{ name: "老周", look: "深蓝围裙" }],
      { name: "后厨", description: "灶台与白汽" },
      "旁白：锅里的水开了。",
      ["老周", "旁白"],
      "老周把面条下进锅里。",
    );
    expect(prompt).toContain("No character speaks");
    expect(prompt).toContain("锅");
  });

  it("extracts props deterministically", () => {
    expect(keyProps("他把湿伞靠在门边，桌上放着账本和一碗面。")).toContain("伞");
    expect(keyProps("她推开门，屋里只有一盏灯。")).toContain("门");
  });
});
