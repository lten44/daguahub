import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { assetKey, buildAssetReferenceIndex } from "./assetReferences.js";

it("protects director-only assets by source and complete relative path", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE storyboard_projects (id TEXT, title TEXT, document_json TEXT); CREATE TABLE director_runs (id TEXT, project_id TEXT, state TEXT); CREATE TABLE director_media (id TEXT, run_id TEXT, state TEXT)");
    db.prepare("INSERT INTO storyboard_projects VALUES (?,?,?)").run("p", "film", JSON.stringify({ director: { cast: [{ images: ["/api/assets/face.png"] }] } }));
    db.prepare("INSERT INTO director_runs VALUES (?,?,?)").run("r", "p", JSON.stringify({ steps: [{ output: { url: "/api/preview?filename=clip.mp4&subfolder=daguahub%2Fdelivery&type=output" } }] }));
    db.prepare("INSERT INTO director_media VALUES (?,?,?)").run("m", "r", JSON.stringify({ tracks: [{ url: "/api/assets/voice.wav" }], output: { url: "/api/assets/film.mp4" } }));
    const index = buildAssetReferenceIndex(db);
    expect(index.get(assetKey("upload", "face.png"))?.[0].name).toContain("导演项目");
    expect(index.get(assetKey("generate", "daguahub/delivery/clip.mp4"))?.[0].name).toContain("制作版本");
    expect(index.get(assetKey("upload", "voice.wav"))?.[0].name).toContain("声音/成片");
    expect(index.has(assetKey("upload", "film.mp4"))).toBe(true);
    expect(index.has(assetKey("generate", "face.png"))).toBe(false);
    expect(index.has(assetKey("generate", "other/clip.mp4"))).toBe(false);
    db.prepare("UPDATE storyboard_projects SET document_json = ?").run("invalid");
    expect(() => buildAssetReferenceIndex(db)).toThrow();
  } finally { db.close(); }
});
