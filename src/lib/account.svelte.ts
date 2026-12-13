import { EVENTS } from "../../shared/api";
import { socket } from "./socket.svelte";
import type { AccountInfo, AccountTokenUsageDailyBucket, RateLimitsResponse } from "./types";

interface AccountResponse {
  account: { account?: AccountInfo | null; requiresOpenaiAuth?: boolean } | null;
  limits: RateLimitsResponse | null;
  usage: { dailyUsageBuckets?: AccountTokenUsageDailyBucket[] | null } | null;
}

class AccountStore {
  info = $state<AccountInfo | null>(null);
  limits = $state<RateLimitsResponse | null>(null);
  dailyUsage = $state<AccountTokenUsageDailyBucket[]>([]);
  error = $state<string | null>(null);

  #pending: Promise<AccountResponse> | null = null;

  constructor() {
    const offMessage = socket.onMessage((msg) => msg.method === EVENTS.accountChanged && void this.refresh());
    const offConnect = socket.onConnect(() => void this.refresh());
    import.meta.hot?.dispose(() => {
      offMessage();
      offConnect();
    });
  }

  async refresh() {
    if (this.#pending || !socket.isHealthy) return;
    const pending = socket.request<AccountResponse>("zane.account");
    this.#pending = pending;
    this.error = null;
    try {
      const { account, limits, usage } = await pending;
      if (pending !== this.#pending) return;
      if (account) this.info = account.account ?? (account.requiresOpenaiAuth ? { plan: "account details unavailable" } : null);
      if (limits) this.limits = limits;
      this.dailyUsage = usage?.dailyUsageBuckets ?? [];
      if (!account && !limits) this.error = "Failed to load account info";
    } catch {
      if (pending === this.#pending && socket.isHealthy) this.error = "Failed to load account info";
    } finally {
      if (pending === this.#pending) this.#pending = null;
    }
  }

  clear() {
    this.#pending = null;
    this.info = null;
    this.limits = null;
    this.dailyUsage = [];
    this.error = null;
  }
}

export const account = new AccountStore();
