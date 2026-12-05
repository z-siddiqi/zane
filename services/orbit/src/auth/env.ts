export interface AuthEnv {
  DB: D1Database;
  ZANE_WEB_JWT_SECRET?: string;
  ZANE_ANCHOR_JWT_SECRET?: string;
}
