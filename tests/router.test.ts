import { expect, test } from "bun:test";

import { createRouter } from "../services/anchor/src/rpc/router";
import { parseRoutedRpcId, routeClientRpcId } from "../services/orbit/src/relay/rpc-route";

const answer = createRouter({ "zane.example": async ({ value }) => ({ value }) });

test("two phones using the same request id get their own replies", async () => {
  for (const ownerId of ["phone-a", "phone-b"]) {
    const id = routeClientRpcId(ownerId, 42);
    const reply = await answer({ id, method: "zane.example", params: { value: ownerId } });
    expect(parseRoutedRpcId(reply?.id)).toEqual({ ownerId, originalId: 42 });
    expect(reply?.result).toEqual({ value: ownerId });
  }
  expect(parseRoutedRpcId("thread-list-1")).toBeNull();
});

test("phones can call only registered methods and receive validation errors", async () => {
  for (const method of ["turn/start", "command/exec", "constructor", "__proto__"]) {
    expect(await answer({ id: 1, method })).toMatchObject({ id: 1, error: { code: -32601 } });
  }
  expect(await answer({ method: "zane.example" })).toBeNull();
  expect(await answer({ id: 2, method: "zane.images.save" })).toMatchObject({
    id: 2, error: { message: expect.stringContaining("dataBase64") },
  });
});
