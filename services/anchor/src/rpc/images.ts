import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { extname, isAbsolute, join, resolve, sep } from "node:path";
import { requestAppServer } from "../app-server";
import type { JsonObject } from "../types";
import { getParamString } from "../utils";

/** Photos sent from the phone; tasks get their path, so history never carries the bytes. */
export const UPLOADS = join(homedir(), ".local", "share", "zane", "uploads");
const GENERATED = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "generated_images");
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
const DEFAULT_MAX_PX = 1600;

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
};

const fail = (id: number | string, message: string): JsonObject => ({ id, error: { code: -1, message } });
const inside = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
const real = (path: string) => realpath(path).catch(() => null);

/** Saves a photo from the phone (already shrunk there) and returns its path for a localImage input. */
export async function handleImageSave(id: number | string, params: JsonObject | null): Promise<JsonObject> {
  const data = Buffer.from(getParamString(params, "dataBase64"), "base64");
  if (!data.length || data.length > MAX_UPLOAD_BYTES) return fail(id, "That photo is too large.");
  const jpeg = data[0] === 0xff && data[1] === 0xd8;
  const png = data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (!jpeg && !png) return fail(id, "Only JPEG and PNG photos can be sent.");
  const path = join(UPLOADS, `${crypto.randomUUID()}${jpeg ? ".jpg" : ".png"}`);
  try {
    await mkdir(UPLOADS, { recursive: true });
    await writeFile(path, data);
  } catch {
    return fail(id, "Couldn't save the photo on the Mac.");
  }
  return { id, result: { path } };
}

/** A task's folder, and the folders its images may come from: that, Codex's generated images, uploads and temp files. */
async function taskFolders(threadId: string): Promise<{ cwd: string; roots: string[] }> {
  const { thread } = await requestAppServer<{ thread: { cwd?: string } }>("thread/read", { threadId, includeTurns: false });
  const cwd = thread.cwd ?? homedir();
  const roots = await Promise.all([cwd, GENERATED, UPLOADS, tmpdir(), "/tmp"].map(real));
  return { cwd, roots: roots.filter((root): root is string => !!root) };
}

/** An image from a task, shrunk on the Mac so the phone gets a small JPEG. */
export async function handleImageRead(id: number | string, params: JsonObject | null): Promise<JsonObject> {
  const threadId = getParamString(params, "threadId");
  const requested = getParamString(params, "path");
  const maxPx = Math.min(3200, Math.max(128, Number(params?.maxPx) || DEFAULT_MAX_PX));
  let folders: { cwd: string; roots: string[] };
  try {
    folders = await taskFolders(threadId);
  } catch {
    return fail(id, "Unknown task.");
  }
  const { cwd, roots } = folders;
  const path = await real(isAbsolute(requested) ? requested : resolve(cwd, requested));
  const type = path ? TYPES[extname(path).toLowerCase()] : undefined;
  if (!path || !type) return fail(id, "Not an image on this Mac.");
  if (!roots.some((root) => inside(path, root))) return fail(id, "That image is outside this task's folders.");
  const info = await stat(path);
  if (!info.isFile()) return fail(id, "Not an image on this Mac.");
  if (info.size > MAX_SOURCE_BYTES) return fail(id, "That image is too large to send.");

  // GIFs stay as they are so they still animate.
  if (type === "image/gif") {
    return { id, result: { mimeType: type, dataBase64: (await readFile(path)).toString("base64") } };
  }
  const dir = await mkdtemp(join(tmpdir(), "zane-image-"));
  try {
    const out = join(dir, "preview.jpg");
    const sips = Bun.spawn(["sips", "-Z", String(maxPx), "-s", "format", "jpeg", "-s", "formatOptions", "70", path, "--out", out], {
      stdout: "ignore",
      stderr: "ignore",
    });
    if ((await sips.exited) !== 0) return fail(id, "Couldn't read that image.");
    return { id, result: { mimeType: "image/jpeg", dataBase64: (await readFile(out)).toString("base64") } };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
