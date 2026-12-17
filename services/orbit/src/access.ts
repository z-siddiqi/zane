import type { Passkey } from "@better-auth/passkey";
import { verifyAuthenticationResponse, type AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getAuthoritativeSessionFromCtx,
  sensitiveSessionMiddleware,
} from "better-auth/api";
import { redeemDeviceCode } from "better-auth/plugins";
import { z } from "zod";

import { base64urlToBytes } from "../../../shared/base64url";
import { isRecord } from "../../../shared/json";
import { findMac, issueMac, revoke } from "./credentials";
import type { Env } from "./types";

/** The only client allowed to use device login: Anchor. */
export const ANCHOR_CLIENT_ID = "zane-anchor";

const CONFIRMATION_LIFETIME = 5 * 60 * 1000;
const NEEDS_CONFIRMATION = ["/device/approve", "/passkey/generate-register-options"];
const idBody = z.object({ id: z.string() });

/** Uses up this session's passkey confirmation. Signed out, only sign-up gets past the endpoint itself. */
const requireConfirmation = createAuthMiddleware(async (ctx) => {
  const current = await getAuthoritativeSessionFromCtx(ctx);
  if (!current) return;
  if (!(await ctx.context.internalAdapter.consumeVerificationValue(`confirmed:${current.session.id}`))) {
    throw new APIError("FORBIDDEN", { message: "Confirm with your passkey first." });
  }
});

/** Zane's own auth routes: passkey confirmation, and managing passkeys, browser sessions and Macs. */
export function access(env: Env, origins: string[]) {
  return {
    id: "zane-access",
    hooks: {
      before: [{ matcher: (ctx) => NEEDS_CONFIRMATION.includes(ctx.path ?? ""), handler: requireConfirmation }],
      after: [
        {
          // Better Auth puts the session token in its JSON. Only the HttpOnly cookie may carry it.
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned as { session?: Record<string, unknown> } | null | undefined;
            if (!returned?.session) return;
            const { token: _, ...session } = returned.session;
            return { ...returned, session };
          }),
        },
      ],
    },
    endpoints: {
      confirmPasskey: createAuthEndpoint(
        "/passkey/confirm",
        {
          method: "POST",
          body: z.object({ response: z.custom<AuthenticationResponseJSON>((value) => isRecord(value) && typeof value.id === "string") }),
          use: [sensitiveSessionMiddleware],
        },
        async (ctx) => {
          const { session, user } = ctx.context.session;
          const { response } = ctx.body;

          // The challenge comes from Better Auth's generate-authenticate-options, and works once.
          const cookie = await ctx.getSignedCookie(ctx.context.createAuthCookie("better-auth-passkey").name, ctx.context.secret);
          const saved = cookie ? await ctx.context.internalAdapter.consumeVerificationValue(cookie) : null;
          const challenge = saved ? JSON.parse(saved.value) : null;
          const passkey = await ctx.context.adapter.findOne<Passkey>({
            model: "passkey",
            where: [{ field: "credentialID", value: response.id }, { field: "userId", value: user.id }],
          });
          const result = passkey && challenge?.type === "authentication" && challenge.userData.id === user.id
            ? await verifyAuthenticationResponse({
                response,
                expectedChallenge: challenge.expectedChallenge,
                expectedOrigin: origins,
                expectedRPID: new URL(ctx.context.baseURL).hostname,
                credential: {
                  id: passkey.credentialID,
                  publicKey: base64urlToBytes(passkey.publicKey),
                  counter: passkey.counter,
                },
                requireUserVerification: true,
              }).catch(() => null)
            : null;
          if (!passkey || !result?.verified) throw new APIError("UNAUTHORIZED", { message: "Couldn't verify that passkey." });

          await ctx.context.adapter.update({
            model: "passkey",
            where: [{ field: "id", value: passkey.id }],
            update: { counter: result.authenticationInfo.newCounter },
          });
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: `confirmed:${session.id}`,
            value: passkey.id,
            expiresAt: new Date(Date.now() + CONFIRMATION_LIFETIME),
          });
          return ctx.json({ success: true });
        }
      ),

      removePasskey: createAuthEndpoint(
        "/passkey/remove",
        { method: "POST", body: idBody, use: [sensitiveSessionMiddleware, requireConfirmation] },
        async (ctx) => {
          // One statement, so two removals at once can't both see a spare passkey.
          const { meta } = await env.DB.prepare(
            "DELETE FROM passkey WHERE id = ?1 AND userId = ?2 AND (SELECT COUNT(*) FROM passkey WHERE userId = ?2) > 1"
          ).bind(ctx.body.id, ctx.context.session.user.id).run();
          if (!meta.changes) throw new APIError("BAD_REQUEST", { message: "You can't remove your only passkey." });
          return ctx.json({ success: true });
        }
      ),

      listBrowserSessions: createAuthEndpoint(
        "/session/list",
        { method: "GET", use: [sensitiveSessionMiddleware] },
        async (ctx) => {
          const current = ctx.context.session;
          const sessions = await ctx.context.internalAdapter.listSessions(current.user.id, { onlyActiveSessions: true });
          return ctx.json(sessions.map(({ id, userAgent, updatedAt }) => ({
            id,
            userAgent: userAgent ?? "",
            lastSeenAt: updatedAt,
            current: id === current.session.id,
          })));
        }
      ),

      revokeBrowserSession: createAuthEndpoint(
        "/session/revoke",
        { method: "POST", body: idBody, use: [sensitiveSessionMiddleware] },
        async (ctx) => {
          await revoke(env, "session", ctx.body.id, ctx.context.session.user.id);
          return ctx.json({ success: true });
        }
      ),

      listMacs: createAuthEndpoint("/mac/list", { method: "GET", use: [sensitiveSessionMiddleware] }, async (ctx) => {
        const { results } = await env.DB.prepare(
          "SELECT id, name, lastSeenAt FROM mac WHERE userId = ? AND expiresAt > ? ORDER BY createdAt"
        ).bind(ctx.context.session.user.id, new Date().toISOString()).all();
        return ctx.json(results);
      }),

      revokeMac: createAuthEndpoint(
        "/mac/revoke",
        { method: "POST", body: idBody, use: [sensitiveSessionMiddleware] },
        async (ctx) => {
          await revoke(env, "mac", ctx.body.id, ctx.context.session.user.id);
          return ctx.json({ success: true });
        }
      ),

      macLogout: createAuthEndpoint("/mac/logout", { method: "POST" }, async (ctx) => {
        const mac = await findMac(env.DB, ctx.headers);
        if (mac) await revoke(env, "mac", mac.id, mac.userId);
        return ctx.json({ success: true });
      }),

      /** Device login's last step (RFC 8628). Better Auth's own version would hand out a web session. */
      macToken: createAuthEndpoint(
        "/mac/token",
        {
          method: "POST",
          body: z.object({
            grant_type: z.literal("urn:ietf:params:oauth:grant-type:device_code"),
            client_id: z.literal(ANCHOR_CLIENT_ID),
            device_code: z.string(),
            name: z.string().trim().min(1).max(64),
          }),
        },
        async (ctx) => {
          const { user } = await redeemDeviceCode({
            ctx,
            deviceCode: ctx.body.device_code,
            authorizeRedemption: () => ({ ownershipWhere: { field: "clientId", value: ANCHOR_CLIENT_ID }, context: null }),
            prepareRedemption: () => null,
          });
          const token = await issueMac(env.DB, user.id, ctx.body.name);
          ctx.setHeader("cache-control", "no-store");
          return ctx.json({ access_token: token, token_type: "Bearer" });
        }
      ),
    },
  } satisfies BetterAuthPlugin;
}
