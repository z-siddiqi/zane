import { expect, test } from "bun:test";

import { createRouter } from "../services/anchor/src/rpc/router";
import { parseRoutedRpcId, routeClientRpcId } from "../services/orbit/src/relay/rpc-route";

const answer = createRouter({ "zane.task.open": async ({ taskId }) => ({ taskId }) as never });

test("two phones using the same request id get their own replies", async () => {
  for (const ownerId of ["phone-a", "phone-b"]) {
    const id = routeClientRpcId(ownerId, 42);
    const reply = await answer({ id, method: "zane.task.open", params: { taskId: ownerId } });
    expect(parseRoutedRpcId(reply?.id)).toEqual({ ownerId, originalId: 42 });
    expect(reply?.result).toEqual({ taskId: ownerId });
  }
  expect(parseRoutedRpcId("thread-list-1")).toBeNull();
});

test("phones can call only registered methods and receive validation errors", async () => {
  for (const method of ["turn/start", "command/exec", "constructor", "__proto__"]) {
    expect(await answer({ id: 1, method })).toMatchObject({ id: 1, error: { code: -32601 } });
  }
  expect(await answer({ method: "zane.task.open" })).toBeNull();
  expect(await answer({ id: 2, method: "zane.images.save" })).toMatchObject({
    id: 2, error: { message: expect.stringContaining("dataBase64") },
  });
});
