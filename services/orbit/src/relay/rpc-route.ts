export type RpcId = string | number;

/** A phone's request id, rewritten so the Anchor's reply finds its way back to that phone. */
export interface RoutedRpcId {
  ownerId: string;
  originalId: RpcId;
}

const PREFIX = "zane:rpc:";

export function routeClientRpcId(connectionId: string, originalId: RpcId): string {
  return `${PREFIX}${encodeURIComponent(JSON.stringify({ ownerId: connectionId, originalId }))}`;
}

export function parseRoutedRpcId(value: unknown): RoutedRpcId | null {
  if (typeof value !== "string" || !value.startsWith(PREFIX)) return null;
  try {
    const decoded = JSON.parse(decodeURIComponent(value.slice(PREFIX.length))) as Partial<RoutedRpcId>;
    if (typeof decoded.ownerId !== "string" || !decoded.ownerId) return null;
    if (typeof decoded.originalId !== "string" && typeof decoded.originalId !== "number") return null;
    return decoded as RoutedRpcId;
  } catch {
    return null;
  }
}
