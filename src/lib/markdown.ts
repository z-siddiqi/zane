import DOMPurify from "dompurify";
import { marked } from "marked";

/** Agent text as sanitised HTML. */
export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(marked.parse(text, { async: false }));
}
