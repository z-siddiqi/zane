import { describe, expect, test } from "bun:test";
import { chatBlocks } from "../src/lib/labels";
import { messageFromItem } from "../src/lib/thread-state";

describe("images in tasks", () => {
  test("a user's photos come from its input", () => {
    const message = messageFromItem("t", "turn", {
      id: "u1",
      type: "userMessage",
      content: [
        { type: "text", text: "What's this?" },
        { type: "localImage", path: "/Users/me/.local/share/zane/uploads/a.jpg" },
        { type: "image", url: "data:image/png;base64,AAAA" },
      ],
    });
    expect(message?.text).toBe("What's this?");
    expect(message?.images).toEqual(["/Users/me/.local/share/zane/uploads/a.jpg", "data:image/png;base64,AAAA"]);
  });

  test("opened and generated images show as images", () => {
    expect(messageFromItem("t", null, { id: "v", type: "imageView", path: "shot.png" })?.images).toEqual(["shot.png"]);
    expect(messageFromItem("t", null, { id: "g", type: "imageGeneration", savedPath: "/g/1.png" })?.images).toEqual(["/g/1.png"]);
    expect(messageFromItem("t", null, { id: "p", type: "imageGeneration", status: "inProgress" })).toBeNull();
  });

  test("a tool's screenshot leaves the step and shows in the conversation", () => {
    const tool = messageFromItem("t", null, {
      id: "m",
      type: "mcpToolCall",
      tool: "take_screenshot",
      status: "completed",
      result: { content: [{ type: "text", text: "done" }, { type: "image", data: "QUJD", mimeType: "image/jpeg" }] },
    });
    expect(tool?.images).toEqual(["data:image/jpeg;base64,QUJD"]);
    expect(tool?.text).not.toContain("QUJD");
    const blocks = chatBlocks(tool ? [tool] : []);
    expect(blocks.map((block) => block.kind)).toEqual(["steps", "message"]);
  });
});
