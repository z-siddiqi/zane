import PhotoSwipe from "photoswipe";
import "photoswipe/style.css";

import { socket } from "./socket.svelte";

const MAX_PX = 1600;
const loaded = new Map<string, Promise<string>>();

export function clearImages(): void {
  loaded.clear();
}

/** A message image as something an <img> can show: Mac paths are fetched (shrunk) through Anchor once. */
export function imageUrl(taskId: string, src: string): Promise<string> {
  if (/^(data|https?):/.test(src)) return Promise.resolve(src);
  const key = `${taskId}\n${src}`;
  let url = loaded.get(key);
  if (!url) {
    url = socket
      .request("zane.images.read", { taskId, path: src })
      .then((image) => `data:${image.mimeType};base64,${image.dataBase64}`);
    url.catch(() => loaded.delete(key));
    loaded.set(key, url);
  }
  return url;
}

/** Shows an image full screen; PhotoSwipe needs its size up front. */
export async function openImage(taskId: string, src: string): Promise<void> {
  const image = new Image();
  image.src = await imageUrl(taskId, src);
  await image.decode();
  const viewer = new PhotoSwipe({
    dataSource: [{ src: image.src, width: image.naturalWidth, height: image.naturalHeight }],
    bgOpacity: 1,
    zoom: false,
    closeSVG: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>',
  });
  viewer.init();
  window.addEventListener("popstate", () => viewer.close(), { once: true });
}

/** Shrinks a picked photo on the phone, saves it on the Mac and returns its path there. */
export async function savePhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_PX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const dataBase64 = canvas.toDataURL("image/jpeg", 0.7).split(",")[1];
  const { path } = await socket.request("zane.images.save", { dataBase64 });
  return path;
}
