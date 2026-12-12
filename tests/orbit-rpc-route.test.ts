import { describe, expect, test } from "bun:test";

import { parseRoutedRpcId, routeClientRpcId } from "../services/orbit/src/relay/rpc-route";

describe("Orbit RPC ownership", () => {
  test("round-trips a phone's request id", () => {
    expect(parseRoutedRpcId(routeClientRpcId("connection-a", 42))).toEqual({ ownerId: "connection-a", originalId: 42 });
  });

  test("does not reinterpret ordinary ids", () => {
    expect(parseRoutedRpcId("thread-list-1")).toBeNull();
  });
});
