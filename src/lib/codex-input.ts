/** A message's input for Codex: the text, then each photo by its path on the Mac. */
export function codexInput(text: string, images: string[] = []): Record<string, unknown>[] {
  return [
    ...(text ? [{ type: "text", text, text_elements: [] }] : []),
    ...images.map((path) => ({ type: "localImage", path })),
  ];
}
