import DOMPurify from "dompurify";
import { marked } from "marked";

const LOCAL_IMAGE = /^(?![a-z][\w+.-]*:|\/\/).+\.(png|jpe?g|webp|gif|heic)$/i;

/** Agent text as sanitised HTML. Images on the Mac are marked with `data-image`, as the browser can't load their paths. */
export function renderMarkdown(text: string): string {
  const body = DOMPurify.sanitize(marked.parse(text, { async: false }), { RETURN_DOM: true }) as HTMLElement;
  for (const el of body.querySelectorAll<HTMLElement>("img[src], a[href]")) {
    const isImage = el.matches("img");
    const path = el.getAttribute(isImage ? "src" : "href")!;
    if (!LOCAL_IMAGE.test(path)) continue;
    const target = isImage ? document.createElement("span") : el;
    try {
      target.dataset.image = decodeURIComponent(path);
    } catch {
      target.dataset.image = path;
    }
    if (isImage) {
      target.textContent = el.getAttribute("alt");
      el.replaceWith(target);
    }
  }
  return body.innerHTML;
}
