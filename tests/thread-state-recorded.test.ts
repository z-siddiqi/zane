import { describe, expect, test } from "bun:test";

import {
  applyNotification,
  applySnapshot,
  createThreadState,
  threadMessages,
  type ThreadState,
  type TurnSnapshot,
} from "../src/lib/thread-state";
import recording from "./fixtures/codex-join-mid-turn.json";

// Real codex-cli 0.160.1 frames: a turn that runs an approved command then streams a long
// answer. `live` saw everything; `joiner` subscribed mid-answer (Anchor replay first), then
// loaded the latest page with `thread/turns/list` (the `snapshot` frame).

type Frame = { method?: string; params?: Record<string, unknown>; snapshot?: TurnSnapshot[] };
const live = recording.live as Frame[];
const joiner = recording.joiner as Frame[];
const threadId = String(live[0]?.params?.threadId);

function play(frames: Frame[], state = createThreadState(threadId)): ThreadState {
  for (const frame of frames) {
    if (frame.snapshot) state = applySnapshot(state, frame.snapshot, { latest: true });
    else if (frame.method && frame.params) state = applyNotification(state, frame.method, frame.params) ?? state;
  }
  return state;
}

function view(state: ThreadState) {
  return threadMessages(state).map(({ id, role, kind, text }) => ({ id, role, kind, text }));
}

describe("recorded codex session", () => {
  const expected = view(play(live));

  test("the live transcript has one entry per item", () => {
    const ids = expected.map((message) => message.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(expected.map((message) => message.role)).toEqual(["user", "assistant", "tool", "assistant"]);
  });

  test("a client that joins mid-answer ends identical to one that watched live", () => {
    expect(view(play(joiner))).toEqual(expected);
  });

  test("the joiner sees the finished command and the partial answer as soon as it loads", () => {
    const snapshotIndex = joiner.findIndex((frame) => frame.snapshot);
    const loaded = view(play(joiner.slice(0, snapshotIndex + 1)));
    expect(loaded.map((message) => message.id)).toEqual(expected.map((message) => message.id));
    expect(loaded[2]?.text).toBe(expected[2]?.text);
    expect(expected[3]?.text.startsWith(loaded[3]?.text ?? "∅")).toBe(true);
  });

  test("a client that reloads mid-answer ends identical, whenever the reload lands", () => {
    const snapshot = joiner.find((frame) => frame.snapshot)!;
    for (let cut = 0; cut <= live.length; cut += 25) {
      const reloaded = play(live.slice(cut), play([...live.slice(0, cut), snapshot]));
      expect(view(reloaded)).toEqual(expected);
    }
  });
});
