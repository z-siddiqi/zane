import { Database } from "bun:sqlite";
import { mock } from "bun:test";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Only exists on Cloudflare. Tests import Orbit dynamically, once this is in place.
mock.module("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(public ctx: unknown, public env: unknown) {}
  },
}));

export const ORIGIN = "https://zane.test";
export const MIGRATION = readFileSync(join(import.meta.dir, "../../../migrations/0001_create_tables.sql"), "utf8");

/** An in-memory database with Zane's schema, behind the parts of D1's API that Orbit uses. */
export function createDb() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(MIGRATION);
  const prepare = (sql: string, params: any[] = []) => {
    const all = async () => {
      const results = sqlite.query(sql).all(...params);
      const { changes } = sqlite.query("SELECT changes() AS changes").get() as { changes: number };
      return { results, success: true, meta: { changes } };
    };
    return {
      bind: (...values: any[]) => prepare(sql, values),
      first: async () => sqlite.query(sql).get(...params) ?? null,
      all,
      run: all,
    };
  };
  const d1 = {
    prepare,
    batch: (statements: ReturnType<typeof prepare>[]) => Promise.all(statements.map((statement) => statement.all())),
    exec: async (sql: string) => sqlite.exec(sql),
  };
  return { sqlite, d1 };
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();

/** A software passkey that answers WebAuthn options the way a browser would. */
export function createPasskey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const credentialId = randomBytes(16);
  const id = credentialId.toString("base64url");
  const clientData = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
  // Flags: user present and verified, plus "credential attached" when registering. The counter stays 0.
  const authenticatorData = (flags: number) => Buffer.concat([sha256("zane.test"), Buffer.from([flags, 0, 0, 0, 0])]);

  return {
    register({ challenge }: { challenge: string }) {
      const coseKey = Buffer.concat([
        Buffer.from("a5010203262001215820", "hex"), Buffer.from(x!, "base64url"),
        Buffer.from("225820", "hex"), Buffer.from(y!, "base64url"),
      ]);
      const authData = Buffer.concat([authenticatorData(0x45), Buffer.alloc(16), Buffer.from([0, 16]), credentialId, coseKey]);
      // CBOR: { fmt: "none", attStmt: {}, authData }
      const attestationObject = Buffer.concat([
        Buffer.from([0xa3, 0x63]), Buffer.from("fmt"), Buffer.from([0x64]), Buffer.from("none"),
        Buffer.from([0x67]), Buffer.from("attStmt"), Buffer.from([0xa0]),
        Buffer.from([0x68]), Buffer.from("authData"), Buffer.from([0x58, authData.length]), authData,
      ]);
      return {
        id, rawId: id, type: "public-key", clientExtensionResults: {},
        response: {
          clientDataJSON: clientData("webauthn.create", challenge).toString("base64url"),
          attestationObject: attestationObject.toString("base64url"),
          transports: ["internal"],
        },
      };
    },
    authenticate({ challenge }: { challenge: string }) {
      const client = clientData("webauthn.get", challenge);
      const authData = authenticatorData(0x05);
      return {
        id, rawId: id, type: "public-key", clientExtensionResults: {},
        response: {
          clientDataJSON: client.toString("base64url"),
          authenticatorData: authData.toString("base64url"),
          signature: sign("sha256", Buffer.concat([authData, sha256(client)]), privateKey).toString("base64url"),
        },
      };
    },
  };
}

/** A browser: keeps Orbit's cookies, and remembers everything its scripts could have read. */
export function createBrowser(fetchOrbit: (request: Request) => Promise<Response>) {
  const cookies = new Map<string, string>();
  const setCookies: string[] = [];
  const readable: string[] = [];

  async function request(path: string, body?: unknown) {
    const response = await fetchOrbit(new Request(`${ORIGIN}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        origin: ORIGIN,
        "cf-connecting-ip": "192.0.2.1",
        "user-agent": "Mozilla/5.0 (iPhone) AppleWebKit Safari",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(cookies.size ? { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    for (const cookie of response.headers.getSetCookie()) {
      setCookies.push(cookie);
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/)!;
      if (value && !/max-age=0/i.test(cookie)) cookies.set(name, value);
      else cookies.delete(name);
    }
    const text = await response.text();
    readable.push(text, ...[...response.headers].filter(([name]) => name !== "set-cookie").map(([, value]) => value));
    return { status: response.status, data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null };
  }

  return {
    request,
    setCookies,
    readable,
    async register(passkey: ReturnType<typeof createPasskey>, name?: string) {
      const query = name ? `?${new URLSearchParams({ context: name })}` : "";
      const options = await request(`/auth/passkey/generate-register-options${query}`);
      if (options.status !== 200) return options;
      return request("/auth/passkey/verify-registration", { response: passkey.register(options.data), createSession: !!name });
    },
    async signIn(passkey: ReturnType<typeof createPasskey>) {
      const { data } = await request("/auth/passkey/generate-authenticate-options");
      return request("/auth/passkey/verify-authentication", { response: passkey.authenticate(data) });
    },
    async confirm(passkey: ReturnType<typeof createPasskey>) {
      const { data } = await request("/auth/passkey/generate-authenticate-options");
      return request("/auth/passkey/confirm", { response: passkey.authenticate(data) });
    },
  };
}
