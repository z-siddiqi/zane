import { socket } from "./socket.svelte";
import { auth } from "./auth.svelte";

interface AnchorInfo {
  id: string;
  hostname: string;
  platform: string;
  connectedAt: string;
}

class AnchorsStore {
  list = $state<AnchorInfo[]>([]);

  constructor() {
    const offConnect = socket.onConnect(() => {
      if (!auth.isLocalMode) socket.send({ type: "orbit.list-anchors" });
    });
    const offMessage = socket.onMessage((msg) => {
      if (msg.type === "orbit.anchors") {
        this.list = (msg.anchors as AnchorInfo[]) ?? [];
      } else if (msg.type === "orbit.anchor-connected") {
        const anchor = msg.anchor as AnchorInfo;
        this.list = [...this.list.filter((a) => a.id !== anchor.id), anchor];
      } else if (msg.type === "orbit.anchor-disconnected") {
        this.list = this.list.filter((a) => a.id !== msg.anchorId);
      }
    });
    import.meta.hot?.dispose(() => {
      offConnect();
      offMessage();
    });
  }
}

export const anchors = new AnchorsStore();
