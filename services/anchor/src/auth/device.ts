import { hostname } from "node:os";

import { AUTH_URL, KEYCHAIN_ITEM } from "../config";

// Must match ANCHOR_CLIENT_ID in Orbit.
const CLIENT_ID = "zane-anchor";
const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

interface TokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

/** Device login (RFC 8628): the user approves a code with their passkey, and this Mac gets its own token. */
export async function deviceLogin(): Promise<string | null> {
  if (!AUTH_URL) {
    console.error("[anchor] AUTH_URL is required for device login");
    return null;
  }

  const post = (path: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(`${AUTH_URL}/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  console.log("\n  Sign in to connect to Orbit:\n");

  try {
    const previous = await Bun.secrets.get(KEYCHAIN_ITEM);
    const codeRes = await post("/device/code", { client_id: CLIENT_ID });
    if (!codeRes.ok) {
      console.error(`[anchor] failed to request device code (${codeRes.status})`);
      return null;
    }
    const code = (await codeRes.json()) as DeviceCodeResponse;

    console.log(`    ${code.verification_uri_complete}\n`);
    console.log(`  Code: \x1b[1m${code.user_code}\x1b[0m\n`);
    try {
      Bun.spawn(["open", code.verification_uri_complete]);
    } catch {
      // The user can open it by hand.
    }
    console.log("  Waiting for approval...");

    const request = {
      grant_type: GRANT_TYPE,
      device_code: code.device_code,
      client_id: CLIENT_ID,
      name: hostname().replace(/\.local$/, "").slice(0, 64) || "Mac",
    };
    const deadline = Date.now() + code.expires_in * 1000;
    let interval = code.interval * 1000;

    while (Date.now() < deadline) {
      await Bun.sleep(interval);

      const res = await post("/mac/token", request);
      const data = (await res.json().catch(() => ({}))) as TokenResponse;

      if (data.access_token) {
        // Retire the old login only after the replacement is safe in Keychain.
        let saved = false;
        try {
          await Bun.secrets.set({ ...KEYCHAIN_ITEM, value: data.access_token });
          saved = true;
        } catch (err) {
          console.error("[anchor] could not save to the Keychain", err);
        }
        const unused = saved ? previous : data.access_token;
        if (unused) {
          const logout = await post("/mac/logout", {}, { authorization: `Bearer ${unused}` }).catch(() => null);
          if (!logout?.ok) console.warn("[anchor] Couldn't revoke the unused Mac credential. Remove it in Settings.");
        }
        if (!saved) return null;
        console.log("  Approved! Saved to your Keychain.");
        return data.access_token;
      }
      if (data.error === "authorization_pending") continue;
      if (data.error === "slow_down") {
        interval += 5_000;
        continue;
      }
      console.error(`  ${data.error_description ?? data.error ?? `Login failed (${res.status}).`} Run 'zane login' to try again.`);
      return null;
    }

    console.error("  Timed out. Run 'zane login' to try again.");
    return null;
  } catch (err) {
    console.error("[anchor] device login failed", err);
    return null;
  }
}

// A running Anchor already owns the local port. Login only updates its credentials.
if (import.meta.main) {
  if (await deviceLogin()) console.log("Restart Anchor to use the new credentials.");
  else process.exitCode = 1;
}
