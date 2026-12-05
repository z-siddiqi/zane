import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { bearer, deviceAuthorization } from "better-auth/plugins";
import type { Env } from "./types";

/** The only client allowed to use device login: Anchor. */
export const ANCHOR_CLIENT_ID = "zane-anchor";

const DAY = 24 * 60 * 60;
/** The Vite dev server, which proxies /auth and /ws to Orbit. */
export const DEV_ORIGIN = "http://localhost:5173";
const NAME_PATTERN = /^[a-z0-9._-]{1,32}$/i;

// Zane accounts are a name plus passkeys. Better Auth requires an email, so each user gets a
// placeholder on a reserved domain that is never shown or mailed.
const placeholderEmail = (name: string) => `${name.toLowerCase()}@users.zane.invalid`;

/**
 * Web sessions use an HttpOnly cookie; Anchor sends its session token as a bearer. Both are
 * checked with `auth.api.getSession`. `origin` is Orbit's own, which also serves the app.
 */
export function createAuth(env: Env, origin: string) {
  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    basePath: "/auth",
    trustedOrigins: [DEV_ORIGIN],
    session: { expiresIn: 90 * DAY, updateAge: DAY },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/device": { window: 60, max: 10 },
        "/device/approve": { window: 60, max: 10 },
      },
    },
    plugins: [
      passkey({
        rpName: "Zane",
        origin: [origin, DEV_ORIGIN],
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        registration: {
          // Signing up is registering a passkey: the client sends the chosen name as `context`,
          // and the user is created only once the passkey is verified.
          requireSession: false,
          resolveUser: async ({ ctx, context }) => {
            const name = context?.trim() ?? "";
            if (!NAME_PATTERN.test(name)) {
              throw new APIError("BAD_REQUEST", { message: "Use up to 32 letters, numbers, dots, dashes or underscores." });
            }
            if (await ctx.context.internalAdapter.findUserByEmail(placeholderEmail(name))) {
              throw new APIError("BAD_REQUEST", { message: "That name is taken." });
            }
            return { id: crypto.randomUUID(), name };
          },
          afterVerification: async ({ ctx, user }) => {
            if (ctx.context.session) return;
            const created = await ctx.context.internalAdapter.createUser(
              { name: user.name, email: placeholderEmail(user.name), emailVerified: false },
              { method: "passkey" }
            );
            return { userId: created.id };
          },
        },
      }),
      deviceAuthorization({
        verificationUri: "/device",
        validateClient: (clientId) => clientId === ANCHOR_CLIENT_ID,
      }),
      bearer(),
    ],
  });
}
