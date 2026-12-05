/** What the text before the cursor is asking to autocomplete: a `/skill` or an `@file`. */
export type Trigger = { kind: "skill" | "file"; query: string } | null;

export function findTrigger(text: string, cursor: number): Trigger {
  const before = text.slice(0, cursor);
  const skill = before.match(/^\/(\S*)$/);
  if (skill) return { kind: "skill", query: skill[1] };
  const file = before.match(/@(\S+)$/);
  if (file) return { kind: "file", query: file[1] };
  return null;
}

/** Replaces the `@query` before the cursor with the chosen path. */
export function insertFile(text: string, cursor: number, path: string): string {
  const at = text.slice(0, cursor).lastIndexOf("@");
  return at < 0 ? text : `${text.slice(0, at)}@${path} ${text.slice(cursor)}`;
}
