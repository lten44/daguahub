import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { storyboardDocument } from "./storyboardProjects.js";
import { directorConfig } from "./director.js";

/** 五个创作模板（E:\000-AIAIAI\写作skill）的短剧一键分镜链路。
 * 小说 → 文案分幕 → 角色形象 → 场景制作 → 镜头节拍 → 镜头提示词 → Storyboard。
 * 每一步都是独立的小请求，避免一次性让本地 7B 生成巨大 JSON 而超时。
 * v2：新增“镜头节拍”步骤，把旁白文案拆成起承转合的可见动作；角色/场景做确定性清洗。 */
type Ai = (script: string, instructions: string) => Promise<unknown>;
export interface ShortDramaPrompts {
  segment: string;
  character: string;
  scene: string;
  shot: string;
}

const OUT_SEGMENT = `

【输出要求】只输出一个 JSON 对象：{"segments":[{"role_name":"角色名或旁白","text_content":"原文片段（一字不改）","emotion_name":"情绪","strength_name":"强度"}, ...]}。
必须完整保留原文，单条不超过50字，旁白情绪用“平静/中等”。`;

const OUT_CHARACTER = `

【输出要求】只输出一个 JSON 对象：{"characters":[{"name":"姓名","aliases":"代称1,代称2","description":"具体年龄、性别、发色、发型、眼睛颜色、脸部特征、上身服装、下身服装；每个角色着装必须不同、便于分辨"}, ...]}。
囊括文中出现过的所有人物（包括“我”），每个有名有姓、有台词或被称呼的角色都必须列出，不要遗漏。`;

const OUT_SCENE = `

【输出要求】只输出一个 JSON 对象：{"scenes":[{"name":"四个字以上的独特场景名","description":"环境类型、具体时间时刻与光线、空间氛围、视觉主要特征，严禁出现任何角色人名","prompt":"英文精简生图提示词，必须以 no humans, empty, landscape only 开头，再写室内/室外、时间、光线、材质与关键陈设"}, ...]}。
按剧情提取 3–5 个**不同空间**：外部环境/入口、主要室内活动区、柜台或工作区、关键道具所在角落；每个场景 prompt 用英文，description 用中文，不输出表格和括号说明。`;

/** 镜头节拍：先搭剧情结构，再写镜头提示词。只用精简规则，避开 15KB 模板对 4K 上下文的压力。 */
const BEAT_RULES = `你是短剧导演。把已分好的文案段落重新组织成固定 8 个最有戏剧张力的可见镜头，形成完整起承转合：
- 起（2 镜）：用具体画面建立人物、时间、地点与处境；
- 承（3 镜）：发展矛盾或悬念，让人物做出选择、暴露关系；
- 转（2 镜）：揭示关键信息或情绪反转；
- 合（1 镜）：给出情绪落点与余味。
规则：
1) 覆盖原文全部关键情节，不得删除人物关系或情感转折；可拆分、合并旁白，但不新增原文没有的情节。
2) 每镜只写“当下可见的一个瞬间”：具体动作、表情、走位、道具、光线；不写心理活动，不把大段旁白当动作。
3) 台词只写角色真正说出口的话；旁白只在必须交代时使用，单独放 voiceover，旁白不能替代画面动作。
4) characters 只列这一镜实际出现在画面里的角色姓名；location 必须使用给定场景名之一；没有台词时 dialogue 留空。
5) 景别 shot_size 只能是 特写/近景/中景/全景/远景；镜头要有变化，避免连续同景别；camera 写景别+运镜（如“近景，缓慢推近”）。
6) action_en 用一句英文写同一可见动作，供视频模型使用。
7) duration_seconds 固定使用给定每镜秒数。
8) 相邻镜头必须承接上一镜的结尾状态：新镜起始动作、人物位置、手中道具、时间/地点/光线都要延续；不要重复上一镜已经拍过的动作。
9) 只有当前说台词的角色可以张嘴；其他角色闭嘴，不做疑似发声的喉部或嘴部动作。
只输出 JSON 对象：{"beats":[{"narrative_role":"起|承|转|合","dramatic_purpose":"这一镜的戏剧作用","location":"场景名","characters":["角色名"],"shot_size":"特写|近景|中景|全景|远景","action":"中文可见动作瞬间","action_en":"English visible action","camera":"景别与运镜","dialogue":"角色名：台词或空字符串","voiceover":"旁白或空字符串","duration_seconds":10}]}。`;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value.trim();
  if (value === null || value === undefined) return fallback;
  if (Array.isArray(value)) return value.map(item => text(item)).filter(Boolean).join(",");
  return String(value).trim();
}
function list(value: unknown, keys: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  const object = record(value);
  for (const key of keys) if (Array.isArray(object[key])) return object[key] as unknown[];
  if (Object.keys(object).length > 0) return [value];
  return [];
}
function clean(value: string): string {
  return value.replace(/[ \t\u3000]+/g, " ").replace(/\s*\n+\s*/g, " ").trim();
}
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** 从描述里彻底移除角色姓名/代称，避免场景与图片提示出现人物映射。 */
function stripNames(value: string, names: string[]): string {
  let output = value;
  for (const name of names) {
    if (!name.trim()) continue;
    output = output.replace(new RegExp(escapeRegExp(name.trim()), "g"), "");
  }
  return clean(output.replace(/[，,；;]{2,}/g, "，").replace(/^[，,；;。\s]+/, "").replace(/[，,；;]\s*([。])/g, "$1"));
}
/** 去掉角色描述开头重复的“名字：”。 */
function stripNamePrefix(value: string, names: string[]): string {
  let output = clean(value);
  for (const name of names) {
    if (!name.trim()) continue;
    output = output.replace(new RegExp(`^\\s*${escapeRegExp(name.trim())}\\s*[：:]\\s*`, ""), "");
  }
  return output;
}

export interface NovelSegment { role_name: string; text_content: string; emotion_name?: string; strength_name?: string }
export interface NovelBeat {
  narrative_role: string;
  dramatic_purpose: string;
  location: string;
  characters: string[];
  shotSize?: string;
  action: string;
  actionEn?: string;
  camera: string;
  dialogue: string;
  voiceover: string;
  duration_seconds: number;
}

/** AI 不可用或输出不合格时的兜底：按句号切分并合并为 35–50 字的旁白片段。 */
export function fallbackSegments(novel: string): NovelSegment[] {
  const sentences = novel.replace(/\r/g, "").match(/[^。！？!?；;\n]+[。！？!?；;]?/g) ?? [];
  const segments: NovelSegment[] = [];
  let buffer = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (!buffer) { buffer = sentence; continue; }
    if ((buffer + sentence).length <= 50) buffer += sentence;
    else { segments.push({ role_name: "旁白", text_content: buffer, emotion_name: "平静", strength_name: "中等" }); buffer = sentence; }
  }
  if (buffer) segments.push({ role_name: "旁白", text_content: buffer, emotion_name: "平静", strength_name: "中等" });
  return segments.length ? segments : [{ role_name: "旁白", text_content: novel.trim().slice(0, 50), emotion_name: "平静", strength_name: "中等" }];
}

/** 按句切分，但引号内的问号/感叹号不当作断句，避免把一句台词拆成两半。 */
export function splitNovelSentences(novel: string): string[] {
  const text = novel.replace(/\r/g, "");
  const result: string[] = [];
  let buffer = "";
  let depth = 0;
  for (const char of text) {
    if (char === "“" || char === "「") depth++;
    else if (char === "”" || char === "」") depth = Math.max(0, depth - 1);
    buffer += char;
    if (depth === 0 && /[。！？!?\n]/.test(char)) {
      const value = buffer.trim();
      if (value && !/^#/.test(value)) result.push(value);
      buffer = "";
    }
  }
  const tail = buffer.trim();
  if (tail && !/^#/.test(tail)) result.push(tail);
  return result;
}

/** 按原文句子做确定性分幕：引号内是台词，按上下文归属说话人；其余作为旁白。 */
export function parseNovelSegments(novel: string, people: { name: string; aliases: string; description: string }[]): NovelSegment[] {
  const names = [...new Set(people.flatMap(item => [item.name, ...item.aliases.split(/[,，、]/).map(alias => alias.trim())]).filter(Boolean))];
  const gender = new Map<string, "male" | "female">();
  for (const person of people) {
    const isFemale = /女/.test(person.description) || /母亲|妈妈|姐|妹|女|婆|娘|阿姨/.test(person.name);
    const isMale = /男/.test(person.description) || /叔|伯|爷|父|爸|哥|弟|先生/.test(person.name);
    gender.set(person.name, isFemale ? "female" : isMale ? "male" : "female");
  }
  const sentences = splitNovelSentences(novel);
  const out: NovelSegment[] = [];
  let lastSpeaker = "";
  let lastMale = "";
  let lastFemale = "";
  const remember = (name: string) => {
    if (!name) return;
    lastSpeaker = name;
    if (gender.get(name) === "male") lastMale = name; else lastFemale = name;
  };
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    const quotes = [...sentence.matchAll(/[“"]([^”"]+)[”"]/g)];
    if (!quotes.length) {
      for (const name of names) if (sentence.includes(name)) remember(name);
      out.push({ role_name: "旁白", text_content: sentence, emotion_name: "平静", strength_name: "中等" });
      continue;
    }
    let rest = sentence;
    for (const match of quotes) {
      const quoteText = match[1].trim();
      const before = sentence.slice(0, match.index ?? 0);
      const after = sentence.slice((match.index ?? 0) + match[0].length);
      const beforeClean = before.replace(/[“"][^”"]*[”"]/g, "");
      const afterClean = after.split(/[“"]/)[0];
      let speaker = "";
      const afterHead = afterClean.replace(/^[，,。！？!?；;：:\s]+/, "").slice(0, 16);
      const speechVerb = /^(说|问|答|道|喊|叫|笑道|低声|开口|喃喃|嘟囔|应道)/;
      const explicitAfter = names.find(name => afterHead.startsWith(name) && speechVerb.test(afterHead.slice(name.length)));
      const beforeTail = beforeClean.slice(-24);
      const explicitBefore = names.find(name => new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(说|问|答|道|喊|叫|笑道|低声|开口|喃喃|嘟囔|应道)[^。！？]{0,6}$`).test(beforeTail));
      if (explicitAfter) speaker = explicitAfter;
      else if (explicitBefore) speaker = explicitBefore;
      else if (lastSpeaker && lastSpeaker !== "旁白") speaker = lastSpeaker;
      if (!speaker) {
        let best = -1;
        for (const name of names) {
          const at = beforeClean.lastIndexOf(name);
          if (at > best) { best = at; speaker = name; }
        }
      }
      if (!speaker) {
        if (/她/.test(`${beforeClean.slice(-8)}${afterClean.slice(0, 10)}`) && lastFemale) speaker = lastFemale;
        else if (/他/.test(`${beforeClean.slice(-8)}${afterClean.slice(0, 10)}`) && lastMale) speaker = lastMale;
      }
      const inQuote = names.filter(name => quoteText.includes(name));
      if (speaker && inQuote.includes(speaker)) speaker = names.find(name => !inQuote.includes(name)) ?? "";
      if (!speaker && inQuote.length) {
        const addressee = inQuote[0];
        speaker = gender.get(addressee) === "male" ? lastFemale : lastMale;
      }
      if (!speaker) speaker = lastSpeaker || names.find(name => !inQuote.includes(name)) || "旁白";
      if (speaker && speaker !== "旁白") remember(speaker);
      out.push({ role_name: speaker || "旁白", text_content: quoteText, emotion_name: "平静", strength_name: "中等" });
      rest = rest.replace(match[0], "");
    }
    const narration = rest.replace(/[：:]\s*$/, "").replace(/[，,]\s*$/, "").trim();
    if (narration.length >= 4) {
      for (const name of names) if (narration.includes(name)) remember(name);
      out.push({ role_name: "旁白", text_content: narration, emotion_name: "平静", strength_name: "中等" });
    }
  }
  return out.length ? out : fallbackSegments(novel);
}

const ACTION_VERBS = /说|问|答|道|喊|叫|抬|摇|点|笑|哭|走|跑|站|坐|蹲|转|低|看|望|盯|递|拿|放|推|拉|开|关|擦|煮|夹|端|接|收|翻|合|穿|脱|抱|扶|碰|握|攥|愣|停|回|吹|喝|吃|咬|躲|冲|追|退|靠|倚|趴|躺|醒|睡|敲|按|掏|摸|拍|指|挥|踢|踩|跨|迈|捞|盛|卧|舀|倒|切|洗|刷|点|数|撕|写|画|读|听|闻|尝|咽|抹|系|解|披|戴|摘|拎|提|扛|搬|挪|塞|藏|找|守|跪|进|出|弯腰|低头|抬头|起身|坐下|转身|回头|伸手|缩手|皱眉|叹气|咬牙|点头|摇头/;
const PROP_WORDS = /面条|一碗面|碗|筷子|勺|锅|账本|本子|照片|信|钥匙|手机|伞|围裙|灯|门|窗|桌|椅|杯|酒|药|钱|刀|花|戒指|项链|眼镜|帽子/g;

function actionKey(value: string): string {
  return value.replace(/[\s，。！？!?；;、：:“”"'‘’]/g, "").slice(0, 80);
}

/** 从桶内所有句子里挑“最像可见动作”的一句，优先角色名+动作动词，并避开上一镜重复。 */
export function pickVisibleAction(sentences: string[], previousAction: string, names: string[]): string {
  const previous = actionKey(previousAction);
  // 一段旁白常把“停手、弯腰、掏本子、翻页”写成一句话。视频模型会在 5 秒里把
  // 所有分句都演一遍，动作就会挤成一团。这里先按逗号切成最小动作单元，再只选一个。
  const candidates = sentences
    .flatMap(sentence => sentence.split(/[。！？!?；;\n，,]/))
    .map(sentence => clean(sentence.replace(/[“"][^”"]*[”"]/g, "").replace(/[：:]/g, "，")))
    .filter(sentence => sentence.length >= 4 && sentence.length <= 90);
  let best = "";
  let bestScore = -Infinity;
  for (const sentence of candidates) {
    if (actionKey(sentence) === previous) continue;
    let score = 0;
    if (names.some(name => name && sentence.includes(name))) score += 4;
    if (ACTION_VERBS.test(sentence)) score += 3;
    if (PROP_WORDS.test(sentence)) score += 1;
    if (/^(这|那|夜|雨|风|灯|巷|屋|天|空气|四周)/.test(sentence) && !names.some(name => sentence.includes(name))) score -= 2;
    PROPS_RESET();
    if (score > bestScore) { bestScore = score; best = sentence; }
  }
  return (best || candidates[0] || "").slice(0, 60);
}

/** 每次正则匹配后重置 lastIndex，避免 /g 状态跨句泄漏。 */
function PROPS_RESET() { PROP_WORDS.lastIndex = 0; }

export function keyProps(value: string): string {
  const found = [...new Set(value.match(PROP_WORDS) ?? [])].slice(0, 5);
  PROP_WORDS.lastIndex = 0;
  return found.length ? found.join("、") : "无特别道具";
}

/** 起承转合的兜底节拍：把段落按顺序合并成 target 个镜头，保证剧情完整、镜头数足够。 */
export function fallbackBeats(segments: NovelSegment[], seconds: number, target = 10, knownNames: string[] = []): NovelBeat[] {
  const count = Math.max(1, Math.min(target, segments.length));
  const buckets: NovelSegment[][] = Array.from({ length: count }, () => []);
  segments.forEach((segment, index) => { buckets[Math.min(count - 1, Math.floor(index * count / segments.length))].push(segment); });
  const sizes = ["全景", "中景", "近景", "特写", "中景", "近景", "特写", "中景", "近景", "全景"];
  const names = [...new Set([
    ...segments.map(item => item.role_name),
    ...knownNames,
  ].filter(name => name && name !== "旁白"))];
  let previousAction = "";
  return buckets.map((bucket, index) => {
    const ratio = index / Math.max(1, count - 1);
    const role = ratio < 0.18 ? "起" : ratio < 0.62 ? "承" : ratio < 0.86 ? "转" : "合";
    const narration = bucket.filter(item => item.role_name === "旁白").map(item => item.text_content).join("");
    const spoken = bucket.filter(item => item.role_name !== "旁白");
    const speaker = spoken[0]?.role_name ?? "";
    const quote = (spoken.map(item => item.text_content).join("").match(/[“"]([^”"]+)[”"]/) ?? [])[1] ?? "";
    const dialogueLines = spoken.map(item => {
      const raw = item.text_content.trim();
      const inner = (raw.match(/[“"]([^”"]+)[”"]/) ?? [])[1] ?? raw;
      return inner ? `${item.role_name}：${inner}` : "";
    }).filter(Boolean);
    const joined = bucket.map(item => item.text_content).join("");
    const visible = clean(joined
      .replace(/[“"][^”"]*[”"]/g, "")
      .replace(/[‘’][^‘’]*[‘’]/g, "")
      .replace(/[：:]/g, "，")
      .replace(/她忽然开口[，,]?|他忽然开口[，,]?/g, "")
      .replace(/，{2,}/g, "，"));
    const action = pickVisibleAction(
      bucket.filter(item => item.role_name === "旁白").map(item => item.text_content),
      previousAction,
      names,
    ) || (speaker ? `${speaker}开口说话` : (visible.split(/[。！？!?；;]/).map(item => item.trim()).filter(Boolean)[0] ?? visible).slice(0, 60));
    previousAction = action;
    return {
      narrative_role: role,
      dramatic_purpose: role === "起" ? "建立人物与处境" : role === "承" ? "推进矛盾" : role === "转" ? "揭示转折" : "收束情绪",
      location: "",
      characters: [...new Set(spoken.map(item => item.role_name).filter(Boolean))],
      shotSize: sizes[index % sizes.length],
      action: action || (speaker ? `${speaker}开口说话` : joined.slice(0, 60)),
      actionEn: "",
      camera: `${sizes[index % sizes.length]}，${index === 0 ? "缓慢推近" : index === count - 1 ? "缓慢拉远" : "固定机位"}`,
      dialogue: dialogueLines.join("\n"),
      voiceover: narration || (speaker && quote ? "" : joined),
      duration_seconds: seconds,
    };
  });
}

const FEMALE_LOOKS = [
  "约二十八岁女性，黑色长发低马尾，深褐色眼睛，清瘦鹅蛋脸，穿深灰针织开衫与黑色长裤",
  "约二十四岁女性，栗色齐肩短发，圆眼睛，穿米白衬衫与浅蓝牛仔裤",
  "约五十五岁女性，花白短发，温和圆脸，穿藏青开衫与深色长裙",
];
const MALE_LOOKS = [
  "约五十八岁男性，花白短发，眼角有细纹，穿深色夹克与灰色长裤，系深蓝围裙",
  "约三十岁男性，黑色短发，方脸，穿藏蓝工装外套与深色长裤",
  "约四十五岁男性，微胖，短寸头，穿棕色夹克与深色长裤",
];
/** 每个角色给出一套不同外观，避免所有角色共用同一段兜底描述。 */
function fallbackLook(name: string, index: number, novel: string): string {
  const at = novel.indexOf(name);
  const context = at >= 0 ? novel.slice(at + name.length, at + name.length + 60) : "";
  const femaleName = /母亲|妈妈|姐|妹|女|婆|娘|阿姨/.test(name);
  const maleName = /叔|伯|爷|父|爸|哥|弟|先生|男/.test(name) || /^老/.test(name);
  const he = context.search(/他/);
  const she = context.search(/她/);
  const female = femaleName || (!maleName && she >= 0 && (he < 0 || she < he));
  const pool = female ? FEMALE_LOOKS : MALE_LOOKS;
  return pool[index % pool.length];
}

/** 只保留人物外观分句，丢掉“旧划痕的桌面”这类误混进角色卡的场景描述。 */
function cleanCharacterDescription(value: string): string {
  const parts = value.split(/[。；;]/).map(item => item.trim()).filter(Boolean);
  return parts.filter(item => /岁|年龄|男|女|发|眼|脸部|面部|面容|身|穿|衣|衫|外套|裙|裤|围裙|皮肤|身材|眉|鼻|嘴|胡须/.test(item)).join("；");
}

/** 从原文动作/对白归属里找高频人名，弥补本地小模型漏人。 */
export function discoverCharacterNames(novel: string): string[] {
  const stop = /凌晨|巷口|面馆|柜台|后厨|围裙|玻璃|白汽|汤锅|窗外|临走|今年|一碗|一只|声音|眼泪|纸上|上面|旧划|靠门|母亲|房东|生日|十年|最后|往后|自己|夏夏|面粉|本子|荷包|汤里|门口|雨下|她刚|他弯/;
  const counts = new Map<string, number>();
  for (const match of novel.matchAll(/([\u4e00-\u9fa5]{2,3})(?=说|问|答|道|喊|叫|抬起头|摇摇头|愣了一下|擦|把|站|坐|盯|走|转|低|夹|愣|开口|笑|点|递|推|拿|收|打开|合上|调)/g)) {
    const name = match[1];
    if (stop.test(name)) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([name, count]) => count >= 2 || /^(老|小|阿)/.test(name))
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
    .slice(0, 6);
}

/** 确保每个角色都有年龄/性别/发色发型/眼睛/脸部特征/上下装，避免角色卡缺项导致两张图撞脸。 */
function ensureLook(description: string, name: string, index: number, novel: string): string {
  const cleaned = cleanCharacterDescription(description);
  if (!cleaned || /没有特别|没有具体|无特别|无具体|未提及|不详|无法判断|没有描述|无描述|不提及|一般不|未说明|不明确/.test(cleaned)) return fallbackLook(name, index, novel);
  // 小模型常把场景/道具分句混进人物外观（如“脸上有旧划痕”“下身穿黑”），直接换确定性外观。
  if (/划痕|桌面|柜台|墙面|照片|面粉/.test(cleaned) || /下身穿[黑白蓝灰红]$/.test(cleaned)) return fallbackLook(name, index, novel);
  const checks = [/岁|年龄/, /男|女/, /发/, /眼/, /脸部|面部|面容|脸/, /衣|穿|衫|外套|裙|裤|围裙/];
  const missing = checks.some(pattern => !pattern.test(cleaned));
  if (!missing) return cleaned;
  if (/岁/.test(cleaned) && /男|女/.test(cleaned) && /发/.test(cleaned) && /脸部|面部|面容|脸/.test(cleaned) && /衣|穿|衫|外套|裙|裤/.test(cleaned)) return `${cleaned}，眼神沉静`;
  const extra = fallbackLook(name, index, novel);
  return clean(`${cleaned}；${extra}`);
}

/** 场景里严禁人物：按分句删除出现人物指代或人物衣物的句子。 */
function removeHumanClauses(value: string): string {
  return value.split(/[，,；;。]/)
    .map(item => item.trim())
    .filter(item => item && !/顾客|客人|人影|人们|有人|男子|女子|女士|男士|一位|老人|少年|女孩|男孩|角色|主角|他|她|风衣|衣服|衣着|围裙|头发|眼泪/.test(item))
    .join("，");
}

function sceneAmbient(sceneName: string): string {
  if (/雨|巷|街/.test(sceneName)) return "雨声、远处车流声与脚步回声";
  if (/面馆|店|屋|厨房|室内/.test(sceneName)) return "碗筷轻响、汤锅沸腾声与室内低频环境声";
  return "自然环境声与轻微空间底噪";
}

function shortLook(value: string): string {
  return clean(value).slice(0, 40);
}

function sceneVisual(description: string, names: string[]): string {
  return stripNames(description, names)
    .replace(/画面提示[:：][\s\S]*$/, "")
    .replace(/不能出现其他人|无人|纯场景|no humans[^。，,]*|empty|landscape only/gi, "")
    .replace(/[，,；;]{2,}/g, "，")
    .replace(/^[，,；;。\s]+|[，,；;。\s]+$/g, "")
    .trim();
}

function shotSizeEnglish(size?: string): string {
  if (size === "特写") return "close-up";
  if (size === "近景") return "medium close-up";
  if (size === "全景") return "wide shot";
  if (size === "远景") return "extreme wide shot";
  return "medium shot";
}

function cameraMotionEnglish(camera: string): string {
  if (/推近|推进/.test(camera)) return "slow push-in";
  if (/拉远|拉远/.test(camera)) return "slow pull-back";
  if (/跟随|跟拍/.test(camera)) return "follow shot";
  if (/摇/.test(camera)) return "slow pan";
  return "locked-off camera";
}

function buildImagePrompt(style: string, action: string, looks: string[], sceneDescription: string, names: string[], shotSize?: string, camera?: string): string {
  const actionWithoutQuotes = action.replace(/[“"][^”"]*[”"]/g, "").replace(/[‘’][^‘’]*[‘’]/g, "");
  const cleanAction = actionWithoutQuotes.replace(/\s+/g, " ").trim();
  const look = looks.length ? looks.map(item => shortLook(item)).join("；") : "人物外观按剧情";
  const scene = sceneVisual(sceneDescription, names).slice(0, 240);
  const framing = shotSize || "中景";
  const motion = camera ? `，${camera}` : "";
  const sty = style || "电影级写实短剧质感，统一色板、光线与镜头语言，画面干净无文字水印";
  return clean(`${sty}。${framing}镜头${motion}。人物外观：${look}。可见动作：${cleanAction}。场景：${scene}。构图要求：主体清晰、环境与人物比例真实、电影级光线与景深。Keyframe. No subtitles, no captions, no on-screen text, no watermark, no logo, no UI overlays, no letters.`).slice(0, 1200);
}

export function buildVideoPrompt(beat: NovelBeat, seconds: number, looks: { name: string; look: string }[], scene: { name: string; description: string; prompt?: string }, dialogue: string, names: string[], previousAction = ""): string {
  const actionWithoutQuotes = beat.action.replace(/[“"][^”"]*[”"]/g, "").replace(/[‘’][^‘’]*[‘’]/g, "");
  const cleanAction = actionWithoutQuotes.replace(/\s+/g, " ").trim();
  const action = (beat.actionEn || "").trim() || cleanAction;
  const mapping = looks.length ? looks.map(item => `${item.name}=${shortLook(item.look)}`).join("; ") : "none";
  const actors = looks.length ? looks.map(item => item.name).join(" and ") : "none";
  const setting = (scene.prompt || scene.description || scene.name).replace(/\s+/g, " ").trim();
  const size = shotSizeEnglish(beat.shotSize);
  const motion = cameraMotionEnglish(beat.camera);
  const line = dialogue.replace(/\n/g, "; ") || "none";
  const previous = previousAction.replace(/\s+/g, " ").trim();
  const spokenLines = dialogue.split("\n").filter(item => item.trim() && !/^旁白\s*[：:]/.test(item.trim()));
  const speaker = (spokenLines[0]?.match(/^([^：:]+)[：:]/)?.[1] ?? "").trim();
  const mouthRule = speaker
    ? `Only ${speaker} moves their lips while speaking; every other character keeps their mouth closed.`
    : "No character speaks; every character keeps their mouth closed.";
  const bridge = previous
    ? `Previous shot end state: ${previous}. Begin this shot from that exact state; do not repeat the previous action. Keep the same time of day, location, light direction, wardrobe and prop positions.`
    : "Opening shot: establish the location, time of day and each character's starting position clearly.";
  const props = keyProps(`${beat.action} ${dialogue} ${setting}`);
  const prompt = `Continuity: keep the exact same person(s), faces, hairstyles, outfits, scene and lighting. Subjects: ${mapping}. Actors present: ${actors}. Shot: ${size}, ${motion}. Visible action: ${action}. Setting: ${setting}. ${bridge} Key props and positions: ${props}. ${mouthRule} Dialogue (do NOT render as on-screen text): ${line}. Motion: one continuous visible action from the first frame to the last frame only; do not add a second action, extra gestures or a new pose. Natural subtle movement, physically plausible, consistent character and environment. No cuts, no montage, no isolated portrait inserts. No subtitles, no captions, no on-screen text, no watermark, no logo, no UI overlays, no letters.`;
  return prompt.slice(0, 1200);
}

export function registerNovelScript(app: FastifyInstance, ai: Ai, prompts: ShortDramaPrompts) {
  app.post("/api/storyboard/novel", async (request, reply) => {
    const parsed = z.object({
      novel: z.string().trim().min(1).max(60_000),
      title: z.string().max(200).default("短剧分镜"),
      style: z.string().max(4000).default(""),
      secondsPerShot: z.number().min(1).max(15).default(6),
    }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "请提供小说正文，最多 60000 字。" });
    const { novel, title, secondsPerShot } = parsed.data;
    const style = parsed.data.style.trim() || "电影级写实短剧质感，统一色板、光线与镜头语言，画面干净无文字水印";

    try {
      // 1) 角色形象（先定角色，才能把原文台词准确归属到人物）
      let characters: { name: string; aliases: string; description: string }[] = [];
      try {
        const result = await ai(novel, prompts.character + OUT_CHARACTER);
        characters = list(result, ["characters", "cast", "items", "data", "result"]).map(item => {
          const row = record(item);
          const name = text(row.name);
          return { name, aliases: text(row.aliases), description: stripNamePrefix(text(row.description, text(row.image_prompt)), [name]) };
        }).filter(item => item.name);
      } catch (error) { app.log.warn({ err: error }, "novel character ai failed"); }
      const discovered = discoverCharacterNames(novel);
      for (const name of discovered) if (!characters.some(item => item.name === name || item.aliases.split(/[,，、]/).map(alias => alias.trim()).includes(name))) characters.push({ name, aliases: "", description: "" });
      for (const item of characters) {
        const canonical = discovered.find(name => name.startsWith("老") && item.name.includes(name.slice(1)) && name !== item.name);
        if (canonical) item.name = canonical;
      }
      const seenNames = new Set<string>();
      characters = characters.filter(item => (seenNames.has(item.name) ? false : (seenNames.add(item.name), true)));
      characters.forEach((item, index) => { item.description = ensureLook(item.description, item.name, index, novel); });
      // 补常见代称：AI 可能给出“周叔”，原文却叫“老周”，互为别名才能正确归属台词。
      for (const item of characters) {
        const aliases = new Set(item.aliases.split(/[,，、]/).map(alias => alias.trim()).filter(Boolean));
        const uncle = item.name.match(/^(.+?)(叔|姨|爷|婶|伯)$/);
        if (uncle) {
          const surname = uncle[1].slice(-1);
          if (novel.includes(`老${surname}`)) aliases.add(`老${surname}`);
        }
        const old = item.name.match(/^老(.+)$/);
        if (old && novel.includes(`${old[1]}叔`)) aliases.add(`${old[1]}叔`);
        if (aliases.size) item.aliases = [...aliases].join("，");
      }

      // 2) 文案分幕：按原文句子确定性拆分（引号台词按上下文归属说话人，避免小模型把角色挂错）
      let segments: NovelSegment[] = parseNovelSegments(novel, characters);
      const roleNames = [...new Set(segments.map(item => item.role_name).filter(name => name && name !== "旁白"))];
      for (const name of roleNames) if (!characters.some(item => item.name === name || item.aliases.split(/[,，、]/).map(alias => alias.trim()).includes(name))) characters.push({ name, aliases: "", description: "" });
      characters.forEach((item, index) => { item.description = ensureLook(item.description, item.name, index, novel); });

      // 3) 场景制作：按剧情确定性拆分外部/室内/工作区，保证镜头有空间变化且无人物
      const shopStory = /店|馆|餐|面|饭|屋|室内|厨房/.test(novel);
      const scenes: { name: string; description: string; prompt: string }[] = shopStory
        ? [
            { name: "雨巷面馆门口", description: "夜里老巷深处的小面馆，玻璃门透出暖黄灯光，门口石板路被雨打湿，街灯与雨丝形成冷蓝反光", prompt: "no humans, empty, landscape only, small noodle shop entrance in a rainy old alley at night, warm tungsten light through glass door, wet stone pavement reflecting cold blue streetlight, rain streaks" },
            { name: "面馆内靠窗座位", description: "面馆室内靠窗的小木桌，暖黄吊灯，桌面有汤碗热气与雨伞水痕，窗外霓虹与雨痕映在玻璃上", prompt: "no humans, empty, landscape only, cozy noodle shop interior, small wooden table by the window, warm pendant light, steam rising from a bowl, rain streaks on glass, neon reflection outside" },
            { name: "柜台与后厨灶台", description: "面馆旧木柜台与后厨灶台，不锈钢汤锅冒着白汽，柜台有划痕，墙上挂着旧记账本与褪色照片", prompt: "no humans, empty, landscape only, old wooden counter and kitchen of a noodle shop, steaming stainless pot, scratched countertop, worn account book and faded photos on the wall, warm practical light" },
          ]
        : [
            { name: "外部环境与入口", description: "故事发生地点的外部环境与入口，具体时间与光线随剧情，空间氛围安静，环境细节清晰", prompt: "no humans, empty, landscape only, exterior establishing view, cinematic practical lighting, clear environmental details" },
            { name: "主要室内空间", description: "与外部相连的主要室内空间，暖色主光与生活痕迹，关键家具与道具清晰", prompt: "no humans, empty, landscape only, warm interior room, soft practical light, lived-in details" },
            { name: "工作区与角落", description: "室内工作区与角落，关键道具与背景陈设清晰，光线层次分明", prompt: "no humans, empty, landscape only, interior work area, key props and background details, layered lighting" },
          ];

      // 4) 镜头节拍：按文案分幕顺序确定性编排 10 个镜头（本地小模型自由发挥会写回旁白，故不采用）
      const beats: NovelBeat[] = fallbackBeats(segments, secondsPerShot, 10, characters.flatMap(item => [item.name, ...item.aliases.split(/[,，、]/).map(alias => alias.trim())]).filter(Boolean));
      /** 分幕 role_name 常挂错；按镜头文本里实际出现的角色名重新绑定出场人物。 */
      const allCastNames = characters.flatMap(item => [item.name, ...item.aliases.split(/[,，、]/).map(alias => alias.trim())]).filter(Boolean);
      for (const beat of beats) {
        const haystack = `${beat.action}${beat.voiceover}`;
        const found = characters.filter(item => [item.name, ...item.aliases.split(/[,，、]/).map(alias => alias.trim())].filter(Boolean).some(name => haystack.includes(name)));
        beat.characters = [...new Set([...beat.characters, ...found.map(item => item.name)])];
        if (/她/.test(beat.action)) {
          const female = characters.find(item => /女/.test(item.description));
          if (female) beat.characters = [...new Set([...beat.characters, female.name])];
        }
        if (/他/.test(beat.action)) {
          const male = characters.find(item => /男/.test(item.description));
          if (male) beat.characters = [...new Set([...beat.characters, male.name])];
        }
      }

      // 5) 只保留镜头里真正出场（beat.characters 点名）且正文（引号外）确实出现的角色，避免只在台词/道具文字里出现的角色生成参考图
      const narrated = novel.replace(/[“"][\s\S]*?[”"]/g, "").replace(/[‘’][\s\S]*?[’']/g, "");
      const inNarration = (item: { name: string; aliases: string }) => narrated.includes(item.name)
        || item.aliases.split(/[,，、]/).some(alias => alias.trim() && narrated.includes(alias.trim()));
      const presentNames = new Set<string>(beats.flatMap(beat => beat.characters));
      const matchesPresent = (name: string, aliases: string) => presentNames.has(name)
        || aliases.split(/[,，、]/).some(alias => alias.trim() && presentNames.has(alias.trim()));
      let keptCharacters = characters.filter(item => matchesPresent(item.name, item.aliases) && inNarration(item));
      if (!keptCharacters.length) keptCharacters = characters.filter(item => roleNames.includes(item.name) && inNarration(item));
      if (!keptCharacters.length) keptCharacters = characters.slice(0, Math.min(2, characters.length));
      if (!keptCharacters.length) keptCharacters = [{ name: "主角", aliases: "", description: fallbackLook("主角", 0, novel) }];

      // 6) 组装 Storyboard
      const narrator = beats.some(item => item.voiceover) || segments.some(item => item.role_name === "旁白");
      const cast = [
        ...(narrator ? [{ id: "narrator", name: "旁白", description: "", images: [] as string[] }] : []),
        ...keptCharacters.map((item, index) => ({
          id: `char-${index + 1}`,
          name: item.name,
          description: `${item.name}：${item.description}`,
          images: [] as string[],
        })),
      ];
      const idByName = new Map<string, string>();
      const charById = new Map<string, { name: string; look: string }>();
      keptCharacters.forEach((item, index) => {
        const id = `char-${index + 1}`;
        idByName.set(item.name, id);
        charById.set(id, { name: item.name, look: item.description });
        for (const alias of item.aliases.split(/[,，、]/).map(value => value.trim()).filter(Boolean)) idByName.set(alias, id);
      });
      const sceneEntities = scenes.map((item, index) => ({
        id: `scene-${index + 1}`,
        name: item.name,
        description: `${item.description}；画面提示：${item.prompt}`,
        prompt: item.prompt,
        images: [] as string[],
      }));
      /** 台词必须能按“角色名：台词”匹配 cast，否则配音会漏读。 */
      const normalizeDialogue = (raw: string, characterIds: string[]) => raw.split(/\n/).map(line => line.trim()).filter(Boolean).map(line => {
        const matched = line.match(/^([^：:]{1,10})[：:]([\s\S]*)$/);
        const first = characterIds[0] ? charById.get(characterIds[0])?.name ?? "" : "";
        if (!matched) return first ? `${first}：${line}` : line;
        const speaker = matched[1].trim();
        const rest = matched[2].trim();
        if (speaker === "旁白") return `旁白：${rest}`;
        const canonical = keptCharacters.find(item => item.name === speaker || item.aliases.split(/[,，、]/).map(alias => alias.trim()).includes(speaker))?.name;
        return `${canonical || first || speaker}：${rest}`;
      }).join("\n");
      const protagonists = keptCharacters.map((_, index) => `char-${index + 1}`);
      const resolveCharacters = (values: string[], fallbackIndex: number) => {
        const result: string[] = [];
        for (const value of values) {
          const id = idByName.get(value);
          if (id && !result.includes(id)) result.push(id);
        }
        if (!result.length) {
          const haystack = `${beats[fallbackIndex]?.action ?? ""}${beats[fallbackIndex]?.dialogue ?? ""}${beats[fallbackIndex]?.voiceover ?? ""}`;
          for (const [name, id] of idByName) if (haystack.includes(name) && !result.includes(id)) result.push(id);
        }
        if (!result.length) result.push(protagonists[Math.min(fallbackIndex, protagonists.length - 1)]);
        return result;
      };
      const pickScene = (beat: NovelBeat, index: number) => {
        const location = beat.location;
        const matched = sceneEntities.find(item => location && (item.name === location || item.name.includes(location) || location.includes(item.name)));
        if (matched) return matched;
        const text = `${beat.action}${beat.dialogue}`;
        if (/柜台|灶|后厨|账本|划痕|下面|煮面|锅|本子|翻到|擦桌/.test(text) && sceneEntities.length >= 3) return sceneEntities[2];
        if ((index === 0 || /巷口|门口|街道|雨中|雨里|伞|外面|走进/.test(text)) && sceneEntities.length >= 1) return sceneEntities[0];
        return sceneEntities.length >= 2 ? sceneEntities[1] : sceneEntities[0];
      };

      let cursor = 0;
      const shots = beats.map((beat, index) => {
        const scene = pickScene(beat, index);
        const characterIds = resolveCharacters(beat.characters, index);
        const looks = characterIds.map(id => charById.get(id)).filter((item): item is { name: string; look: string } => !!item);
        const names = [...keptCharacters.flatMap(item => [item.name, ...item.aliases.split(/[,，、]/).map(alias => alias.trim())]).filter(Boolean), "母亲", "妈妈", "父亲", "爸爸", "旁白"];
        const dialogue = normalizeDialogue([beat.dialogue, beat.voiceover ? `旁白：${beat.voiceover}` : ""].filter(Boolean).join("\n"), characterIds);
        const spoken = normalizeDialogue([beat.dialogue].filter(Boolean).join("\n"), characterIds);
        const shotSize = beat.shotSize || (/特写/.test(beat.camera) ? "特写" : /近景/.test(beat.camera) ? "近景" : /全景/.test(beat.camera) ? "全景" : /远景/.test(beat.camera) ? "远景" : "中景");
        const promptImage = buildImagePrompt(style, beat.action, looks.map(item => item.look), scene?.description ?? style, names, shotSize, beat.camera);
        const previousAction = index > 0 ? beats[index - 1]?.action ?? "" : "";
        const promptVideo = buildVideoPrompt(beat, beat.duration_seconds, looks, { name: scene?.name ?? "场景", description: scene?.description ?? "", prompt: scene?.prompt }, spoken, names, previousAction);
        const previousState = previousAction
          ? `上一镜结束状态：${previousAction}；本镜从该状态继续，不重复上一镜动作。`
          : "开场镜头：建立地点、时间与人物起始位置。";
        const start = cursor;
        const end = start + beat.duration_seconds;
        cursor = end;
        return {
          index: index + 1,
          start,
          end,
          duration: beat.duration_seconds,
          action: beat.action,
          summary: beat.action,
          camera: beat.camera,
          shotSize,
          promptImage,
          promptVideo,
          dialogue,
          characters: characterIds,
          continuity: scene?.id ?? "scene-1",
          sceneId: scene?.id,
          staging: clean(`${scene?.name ?? "场景"}；${scene?.description ?? ""}；时间/光线：同一场景内延续上一镜，跨场景保持同一时间线；关键道具：${keyProps(`${beat.action}${beat.dialogue}`)}；${previousState}`).slice(0, 600),
        };
      });

      return storyboardDocument.parse({
        title,
        // 短剧新项目默认用“动作尾段参考”：下一镜会带上一镜最后约 2 秒，而不是只带上一张静态分镜图。
        director: directorConfig.parse({ style, cast, scenes: sceneEntities, continuity: "motion" }),
        script: novel,
        analyzer: "novel-shortdrama-draft",
        format: { aspect: "9:16", width: 480, height: 864, fps: 24 },
        shots,
      });
    } catch (error) {
      app.log.warn({ err: error }, "novel storyboard failed");
      return reply.code(422).send({ error: error instanceof z.ZodError ? "分镜结构不完整，请缩短小说或重试。" : error instanceof Error ? error.message : "小说分镜失败。" });
    }
  });
}
