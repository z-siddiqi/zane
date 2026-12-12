import type {
  AccountInfo,
  AccountPayload,
  AccountReadResponse,
  AccountTokenUsageResponse,
  RateLimitSnapshot,
  RateLimitResetCreditConsumeResponse,
  RateLimitResetCreditsSummary,
  RateLimitsResponse,
} from "./types";
import { EVENTS } from "../../shared/api";
import { socket } from "./socket.svelte";

const STORE_KEY = "__zane_account_store__";

function accountLabel(type: string | undefined): string {
  if (type === "chatgpt") return "ChatGPT";
  if (type === "apiKey") return "API key";
  if (type === "amazonBedrock") return "Amazon Bedrock";
  return type || "account";
}

class AccountStore {
  info = $state<AccountInfo | null>(null);
  rateLimits = $state<RateLimitSnapshot | null>(null);
  rateLimitsByLimitId = $state<Record<string, RateLimitSnapshot> | null>(null);
  rateLimitResetCredits = $state<RateLimitResetCreditsSummary | null>(null);
  usage = $state<AccountTokenUsageResponse | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);

  #refreshing = false;

  constructor() {
    socket.onMessage((msg) => msg.method === EVENTS.accountChanged && void this.refresh());
    socket.onConnect(() => {
      void this.refresh();
    });
  }

  async refresh() {
    if (this.#refreshing) return;
    if (socket.status !== "connected") {
      this.clear();
      return;
    }

    this.#refreshing = true;
    this.loading = true;
    this.error = null;

    try {
      const view = await socket.request<{
        account: AccountReadResponse | null;
        limits: RateLimitsResponse | null;
        usage: AccountTokenUsageResponse | null;
      }>("zane.account");
      if (view.account) this.info = this.#normalizeAccount(view.account);
      if (view.limits) this.#applyRateLimits(view.limits);
      this.usage = view.usage;
      if (!view.account && !view.limits) this.error = "Failed to load account info";
    } catch {
      this.error = "Failed to load account info";
    } finally {
      this.loading = false;
      this.#refreshing = false;
    }
  }

  clear() {
    this.info = null;
    this.rateLimits = null;
    this.rateLimitsByLimitId = null;
    this.rateLimitResetCredits = null;
    this.usage = null;
    this.loading = false;
    this.error = null;
  }

  async consumeResetCredit(creditId?: string | null): Promise<RateLimitResetCreditConsumeResponse> {
    const result = await socket.request<RateLimitResetCreditConsumeResponse>("zane.account.resetLimits", creditId ? { creditId } : {});
    await this.refresh();
    return result;
  }

  #applyRateLimits(response: RateLimitsResponse) {
    this.rateLimits = response.rateLimits;
    this.rateLimitsByLimitId = response.rateLimitsByLimitId ?? null;
    this.rateLimitResetCredits = response.rateLimitResetCredits ?? null;
  }

  #normalizeAccount(response: AccountReadResponse): AccountInfo | null {
    const raw = response.account;
    if (!raw) {
      return response.requiresOpenaiAuth ? { requiresOpenaiAuth: true, plan: "account details unavailable" } : null;
    }

    const account = raw as AccountPayload & AccountInfo;
    const type = account.type;
    return {
      type,
      email: account.email ?? undefined,
      name: account.name ?? undefined,
      plan: account.plan ?? account.planType ?? accountLabel(type),
      planType: account.planType ?? null,
      requiresOpenaiAuth: response.requiresOpenaiAuth ?? account.requiresOpenaiAuth,
    };
  }
}

function getStore(): AccountStore {
  const global = globalThis as Record<string, unknown>;
  if (!global[STORE_KEY]) {
    global[STORE_KEY] = new AccountStore();
  }
  return global[STORE_KEY] as AccountStore;
}

export const account = getStore();
