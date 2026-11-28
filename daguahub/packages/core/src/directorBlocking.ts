import type { CastMember, DirectorShot } from "./director.js";

function speakerOf(dialogue: string, names: string[]): string {
  for (const raw of dialogue.split(/\n/)) {
    const line = raw.trim();
    const match = line.match(/^([^：:]{1,12})[：:]\s*(.+)$/);
    if (!match) continue;
    const candidate = match[1].trim();
    if (candidate === "旁白" || candidate === "narrator") continue;
    const exact = names.find(name => name === candidate);
    if (exact) return exact;
    const partial = names.find(name => candidate.includes(name) || name.includes(candidate));
    if (partial) return partial;
  }
  return "";
}

function spokenDialogue(shot: DirectorShot): string {
  return (shot.dialogue || "").split(/\n/).filter(line => line.trim() && !/^\s*(?:旁白|narrator)\s*[：:]/i.test(line)).join("\n");
}

/**
 * Explicit screen-direction and eyeline instruction for shots with more than one actor.
 * H3/reference models otherwise tend to stage everyone front-facing to camera.
 */
export function directorBlockingForShot(shot: DirectorShot, cast: CastMember[]): string {
  const active = cast.filter(item => item.id !== "narrator" && item.name !== "旁白" && (shot.characters === undefined || shot.characters.includes(item.id)));
  const names = active.map(item => item.name);
  const dialogue = spokenDialogue(shot);
  const hasTalk = !!dialogue || /(?:说|问|答|道|喊|叫|开口|低语|嘟囔|告诉|回应|开口说)/.test(`${shot.promptVideo || ""}${shot.action || ""}`);

  if (!names.length) return "";
  if (names.length === 1) {
    if (!hasTalk) return "";
    return `Solo dialogue staging: ${names[0]} speaks to an off-screen partner. Turn the head and eyes slightly toward the partner in a three-quarter view; do not look straight into the camera lens. The listener is off-camera and must not appear.`;
  }

  const speaker = speakerOf(dialogue, names) || (hasTalk ? names[0] : "");
  const others = names.filter(name => name !== speaker);
  const counterpart = others[0] || names[1];
  const extra = names.length > 2 ? ` Keep the remaining characters (${names.filter(name => name !== speaker && name !== counterpart).join(", ")}) behind or beside this pair without blocking their faces.` : "";
  if (!speaker) {
    return `Group staging (authoritative): ${names.join(", ")} share one coherent scene and turn their bodies and gaze toward the shared action or object. Do not line them up side by side facing the camera. Keep clear left-right positions and a readable eyeline between them.${extra}`;
  }
  return `Conversation blocking (authoritative): ${speaker} is on screen-left and ${counterpart} is on screen-right. Both torsos are angled three-quarters toward each other, their faces are turned toward each other, and their eyes meet at the same eye level across a small conversational gap. They are clearly facing each other, not side by side facing the camera. Do not let a counter, table, bowl, prop or foreground object block their faces or eyeline. Only ${speaker} speaks, with visible lip movement; ${counterpart} looks at ${speaker}'s eyes and listens with mouth closed.${extra}`;
}
