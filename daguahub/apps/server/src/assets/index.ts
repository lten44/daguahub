import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { registerAssetCards, type AssetCardsOptions } from "./cards.js";
import { registerAssetLineage } from "./lineage.js";

export type AssetsOptions = AssetCardsOptions;

/**
 * 资产中枢与溯源：一个入口注册两张表、11 条路由（/api/assets/casts* ×8、
 * /api/assets/lineage* ×2、/api/editor/projects/:id/lineage ×1）。
 * 前缀沿用既有 /api/assets（只新增路径，不改任何已有 URL）。
 */
export function registerAssets(app: FastifyInstance, db: DatabaseSync, options: AssetsOptions = {}): void {
  registerAssetLineage(app, db);
  registerAssetCards(app, db, options);
}
