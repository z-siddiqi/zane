import { describe, expect, test } from "bun:test";

import {
  addEntry,
  appendDelta,
  applyReplay,
  applySnapshot,
  createThreadState,
  errorNotice,
  itemCompleted,
  itemStarted,
  latestTurnStatus,
  threadMessages,
  turnCompleted,
  turnStarted,
  upsertRequest,
  type ThreadState,
} from "../src/lib/thread-state";

const threadId = "thread-1";
// UUIDv7-like ids sort chronologically.
const turn1 = "01a1-turn-1";
const turn2 = "01a2-turn-2";
const turn3 = "01a3-turn-3";

const user = (id: string, text: string) => ({ id, type: "userMessage", content: [{ type: "text", text }] });
const agent = (id: string, text: string) => ({ id, type: "agentMessage", text });
const command = (id: string, status: string, output = "") => ({
  id,
  type: "commandExecution",
  command: "ls",
  status,
  aggregatedOutput: output,
  ...(status === "completed" ? { exitCode: 0 } : {}),
});

function texts(state: ThreadState): string[] {
  return threadMessages(state).map((message) => message.text);
}

function ids(state: ThreadState): string[] {
  return threadMessages(state).map((message) => message.id);
}

/** A live turn: user message, finished command, then an agent message mid-stream. */
function liveTurn(): ThreadState {
  let state = turnStarted(createThreadState(threadId), { id: turn1, status: "inProgress", startedAt: 100 });
  state = itemStarted(state, turn1, user("u1", "Do it"));
  state = itemCompleted(state, turn1, user("u1", "Do it"));
  state = itemStarted(state, turn1, command("c1", "inProgress"));
  state = appendDelta(state, { turnId: turn1, itemId: "c1", delta: "a.txt\n", role: "tool", kind: "command" });
  state = itemCompleted(state, turn1, command("c1", "completed", "a.txt\n"));
  state = itemStarted(state, turn1, agent("m1", ""));
  state = appendDelta(state, { turnId: turn1, itemId: "m1", delta: "Half way", role: "assistant" });
  return state;
}

describe("joining or reconnecting mid-turn", () => {
  test("a mid-turn snapshot does not duplicate live items", () => {
    const state = applySnapshot(liveTurn(), [{
      id: turn1,
      status: "inProgress",
      startedAt: 100,
      items: [user("u1", "Do it"), command("c1", "completed", "a.txt\n")],
    }], { latest: true });

    expect(ids(state)).toEqual(["u1", "c1", "m1"]);
    expect(texts(state)).toEqual(["Do it", "$ ls\na.txt\n", "Half way"]);
    expect(latestTurnStatus(state)).toBe("InProgress");
  });

  test("a joiner sees finished items from the snapshot and the in-flight one from the replay", () => {
    let state = applyReplay(createThreadState(threadId), turn1, [
      { itemId: "m1", role: "assistant", text: "Half way", item: agent("m1", "") },
    ]);
    state = applySnapshot(state, [{
      id: turn1,
      status: "inProgress",
      items: [user("u1", "Do it"), command("c1", "completed", "a.txt\n")],
    }], { latest: true });
    state = appendDelta(state, { turnId: turn1, itemId: "m1", delta: " there", role: "assistant" });

    expect(texts(state)).toEqual(["Do it", "$ ls\na.txt\n", "Half way there"]);
  });

  test("replays are idempotent and never shorten streamed text", () => {
    let state = liveTurn();
    state = appendDelta(state, { turnId: turn1, itemId: "m1", delta: " and more", role: "assistant" });
    state = applyReplay(state, turn1, [{ itemId: "m1", role: "assistant", text: "Half way", item: agent("m1", "") }]);
    state = applyReplay(state, turn1, [{ itemId: "m1", role: "assistant", text: "Half way", item: agent("m1", "") }]);

    expect(texts(state).at(-1)).toBe("Half way and more");
  });

  test("a replay catches up text missed while disconnected", () => {
    const state = applyReplay(liveTurn(), turn1, [
      { itemId: "m1", role: "assistant", text: "Half way through it", item: agent("m1", "") },
    ]);
    expect(texts(state).at(-1)).toBe("Half way through it");
  });

  test("a stale snapshot never reopens an item we saw complete", () => {
    let state = liveTurn();
    state = applySnapshot(state, [{
      id: turn1,
      status: "inProgress",
      items: [user("u1", "Do it"), command("c1", "inProgress")],
    }], { latest: true });

    const cmd = threadMessages(state).find((message) => message.id === "c1");
    expect(cmd?.text).toBe("$ ls\na.txt\n");
    expect(cmd?.streaming).toBeFalsy();
  });

  test("a stale snapshot never reopens a turn we saw complete", () => {
    let state = turnCompleted(liveTurn(), { id: turn1, status: "completed" });
    state = applySnapshot(state, [{ id: turn1, status: "inProgress", items: [user("u1", "Do it")] }], { latest: true });
    expect(latestTurnStatus(state)).toBe("Completed");
    expect(texts(state)).toEqual(["Do it", "$ ls\na.txt\n", "Half way"]);
  });

  test("a stale snapshot preserves an answer that completed after it was taken", () => {
    let state = itemCompleted(liveTurn(), turn1, agent("m1", "Finished answer."));
    state = turnCompleted(state, { id: turn1, status: "completed" });
    state = applySnapshot(state, [{
      id: turn1, status: "inProgress", items: [user("u1", "Do it")],
    }], { latest: true });
    expect(texts(state)).toEqual(["Do it", "$ ls\na.txt\n", "Finished answer."]);
    expect(threadMessages(state).some((message) => message.streaming)).toBe(false);
  });

  test("a snapshot completes items that finished while we were away", () => {
    const state = applySnapshot(liveTurn(), [{
      id: turn1,
      status: "completed",
      items: [user("u1", "Do it"), command("c1", "completed", "a.txt\n"), agent("m1", "Half way done.")],
    }], { latest: true });

    expect(texts(state)).toEqual(["Do it", "$ ls\na.txt\n", "Half way done."]);
    expect(threadMessages(state).some((message) => message.streaming)).toBe(false);
  });
});

describe("live streaming", () => {
  test("a repeated item/started does not reset streamed text", () => {
    let state = turnStarted(createThreadState(threadId), { id: turn1 });
    state = itemStarted(state, turn1, command("c1", "inProgress"));
    state = appendDelta(state, { turnId: turn1, itemId: "c1", delta: "out", role: "tool", kind: "command" });
    state = itemStarted(state, turn1, command("c1", "inProgress"));
    expect(texts(state)).toEqual(["$ ls\nout"]);
  });

  test("the completed item replaces streamed text instead of merging with it", () => {
    let state = turnStarted(createThreadState(threadId), { id: turn1 });
    state = appendDelta(state, { turnId: turn1, itemId: "m1", delta: "<proposed_plan>\nPlan", role: "assistant" });
    state = itemCompleted(state, turn1, agent("m1", "<proposed_plan>\nPlan</proposed_plan>"));
    expect(texts(state)).toEqual(["Plan"]);
  });

  test("late deltas after completion are ignored", () => {
    let state = turnStarted(createThreadState(threadId), { id: turn1 });
    state = itemCompleted(state, turn1, agent("m1", "Done."));
    state = appendDelta(state, { turnId: turn1, itemId: "m1", delta: "Done.", role: "assistant" });
    expect(texts(state)).toEqual(["Done."]);
  });

  test("reasoning sections stream with the separator the completed item uses", () => {
    let state = turnStarted(createThreadState(threadId), { id: turn1 });
    state = appendDelta(state, { turnId: turn1, itemId: "r1", delta: "First", role: "assistant", kind: "reasoning" });
    state = appendDelta(state, { turnId: turn1, itemId: "r1", delta: "\n\n", role: "assistant", kind: "reasoning" });
    state = appendDelta(state, { turnId: turn1, itemId: "r1", delta: "Second", role: "assistant", kind: "reasoning" });
    const streamed = texts(state)[0];
    state = itemCompleted(state, turn1, { id: "r1", type: "reasoning", summary: ["First", "Second"], content: [] });
    expect(texts(state)[0]).toBe(streamed);
  });

  test("turn completion stops streaming and clears its requests", () => {
    let state = liveTurn();
    state = upsertRequest(state, turn1, { id: "approval-c2", threadId, role: "approval", text: "Approve?" });
    state = turnCompleted(state, { id: turn1, status: "interrupted" });

    expect(latestTurnStatus(state)).toBe("Interrupted");
    expect(threadMessages(state).some((message) => message.streaming)).toBe(false);
    expect(state.requests).toEqual([]);
    expect(texts(state).slice(-2)).toEqual(["Half way", "Interrupted"]);
  });

  test("an interrupted turn stays marked after a reload", () => {
    const state = applySnapshot(createThreadState(threadId), [
      { id: turn1, status: "interrupted", items: [user("u1", "Do it")] },
    ], { latest: true });
    expect(texts(state)).toEqual(["Do it", "Interrupted"]);
  });

  test("an error notification and the turn's error render once", () => {
    let state = liveTurn();
    state = addEntry(state, turn1, errorNotice(threadId, turn1, "Rate limited"));
    state = turnCompleted(state, { id: turn1, status: "failed", error: { message: "Rate limited" } });
    expect(texts(state).filter((text) => text === "Rate limited")).toHaveLength(1);
  });
});

describe("history pages", () => {
  const page = (...turns: Array<[string, string]>) =>
    turns.map(([id, text]) => ({ id, status: "completed", items: [user(`u-${id}`, text)] }));

  test("an older page is prepended", () => {
    let state = applySnapshot(createThreadState(threadId), page([turn2, "two"], [turn3, "three"]), { latest: true });
    state = applySnapshot(state, page([turn1, "one"]), { latest: false });
    expect(texts(state)).toEqual(["one", "two", "three"]);
  });

  test("reloading the latest page keeps older pages", () => {
    let state = applySnapshot(createThreadState(threadId), page([turn2, "two"], [turn3, "three"]), { latest: true });
    state = applySnapshot(state, page([turn1, "one"]), { latest: false });
    state = applySnapshot(state, page([turn2, "two"], [turn3, "three"]), { latest: true });
    expect(texts(state)).toEqual(["one", "two", "three"]);
  });

  test("rolled-back turns disappear", () => {
    let state = applySnapshot(createThreadState(threadId), page([turn1, "one"], [turn2, "two"], [turn3, "three"]), {
      latest: true,
    });
    state = applySnapshot(state, page([turn1, "one"]), { latest: true });
    expect(texts(state)).toEqual(["one"]);
  });

  test("a turn that started after the request survives the response", () => {
    let state = turnStarted(createThreadState(threadId), { id: turn2 });
    state = itemStarted(state, turn2, user("u2", "new"));
    state = applySnapshot(state, page([turn1, "one"]), { latest: true });
    expect(texts(state)).toEqual(["one", "new"]);
  });

  test("a turn that finishes while history is loading survives a stale latest page", () => {
    let state = applySnapshot(createThreadState(threadId), page([turn1, "one"]), { latest: true });
    const completedAtRequest = new Set([turn1]);
    state = turnStarted(state, { id: turn2 });
    state = itemCompleted(state, turn2, user("u2", "new"));
    state = turnCompleted(state, { id: turn2, status: "completed" });
    state = applySnapshot(state, page([turn1, "one"]), { latest: true, completedAtRequest });
    expect(texts(state)).toEqual(["one", "new"]);
    expect(latestTurnStatus(state)).toBe("Completed");
  });

  test("client annotations survive a reload of their turn", () => {
    let state = applySnapshot(createThreadState(threadId), page([turn1, "one"]), { latest: true });
    state = addEntry(state, turn1, { id: "diff-1", threadId, role: "tool", kind: "diff", text: "+x" });
    state = applySnapshot(state, page([turn1, "one"]), { latest: true });
    expect(texts(state)).toEqual(["one", "+x"]);
  });

  test("a plan is approved once something follows it", () => {
    const state = applySnapshot(createThreadState(threadId), [
      { id: turn1, status: "completed", items: [{ id: "p1", type: "plan", text: "Plan" }] },
      { id: turn2, status: "completed", items: [user("u2", "Go")] },
    ], { latest: true });
    expect(threadMessages(state)[0]?.planStatus).toBe("approved");
  });
});

describe("requests after reconnect", () => {
  for (const status of ["completed", "interrupted", "failed"]) {
    test(`a ${status} snapshot expires approvals and questions for its turn`, () => {
      let state = liveTurn();
      state = upsertRequest(state, turn1, { id: "approval", threadId, role: "approval", text: "Approve?" });
      state = upsertRequest(state, turn1, { id: "question", threadId, role: "assistant", text: "Which?" });
      state = upsertRequest(state, turn2, { id: "new-approval", threadId, role: "approval", text: "New approval" });
      state = applySnapshot(state, [{ id: turn1, status, items: [] }], { latest: true });
      expect(state.requests.map((request) => request.id)).toEqual(["new-approval"]);
    });
  }

  test("requests remain while their turn is active", () => {
    let state = upsertRequest(liveTurn(), turn1, { id: "approval", threadId, role: "approval", text: "Approve?" });
    state = applySnapshot(state, [{ id: turn1, status: "inProgress", items: [] }], { latest: true });
    expect(state.requests.map((request) => request.id)).toEqual(["approval"]);
  });

  test("requests for a rolled-back turn are removed", () => {
    let state = applySnapshot(createThreadState(threadId), [
      { id: turn1, status: "completed", items: [] },
      { id: turn2, status: "completed", items: [] },
    ], { latest: true });
    state = upsertRequest(state, turn2, { id: "expired", threadId, role: "approval", text: "Approve?" });
    state = applySnapshot(state, [{ id: turn1, status: "completed", items: [] }], { latest: true });
    expect(state.requests).toEqual([]);
  });

  test("requests without a turn are preserved", () => {
    let state = upsertRequest(createThreadState(threadId), null, {
      id: "thread-request", threadId, role: "approval", text: "Approve?",
    });
    state = applySnapshot(state, [{ id: turn1, status: "completed", items: [] }], { latest: true });
    expect(state.requests.map((request) => request.id)).toEqual(["thread-request"]);
  });
});
