import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from "@simplewebauthn/types";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";

import type { AuthEnv } from "./env";
import type { PendingUser, StoredCredential, StoredUser } from "./types";
import { authCorsHeaders, base64UrlDecode, base64UrlEncode, getRpId, isAllowedOrigin } from "./utils";
import { createSession, refreshSession, verifySession } from "./session";
import {
  createUser,
  getCredential,
  getUserById,
  getUserByName,
  hasAnyUsers,
  listCredentials,
  randomUserId,
  revokeSession,
  updateCounter,
  upsertCredential,
} from "./db";
import { CHALLENGE_TTL_MS, consumeChallenge, setChallenge } from "./challenge";
import {
  DEVICE_CODE_TTL_MS,
  authoriseDeviceCode,
  consumeDeviceCode,
  createDeviceCode,
  pollDeviceCode,
} from "./device-codes";

interface RegisterOptionsRequest {
  name?: string;
  displayName?: string;
}

interface RegisterVerifyRequest {
  credential: RegistrationResponseJSON;
}

interface LoginOptionsRequest {
  username: string;
}

interface LoginVerifyRequest {
  credential: AuthenticationResponseJSON;
}

async function handleSession(req: Request, env: AuthEnv): Promise<Response> {
  const session = await verifySession(req, env);
  const systemHasUsers = await hasAnyUsers(env);

  let user = null;
  let hasPasskey = false;

  if (session) {
    const storedUser = await getUserById(env, session.sub);
    if (storedUser) {
      user = { id: storedUser.id, name: storedUser.name };
      const credentials = await listCredentials(env, storedUser.id);
      hasPasskey = credentials.length > 0;
    }
  }

  return Response.json(
    {
      authenticated: Boolean(session && user),
      user,
      hasPasskey,
      systemHasUsers,
    },
    { status: 200, headers: authCorsHeaders(req, env) }
  );
}

async function handleRegisterOptions(req: Request, env: AuthEnv): Promise<Response> {
  const session = await verifySession(req, env);
  const body = (await req.json()) as RegisterOptionsRequest;

  const origin = req.headers.get("origin");
  if (!isAllowedOrigin(origin, env)) {
    return Response.json({ error: "Origin not allowed." }, { status: 403, headers: authCorsHeaders(req, env) });
  }

  let userId: string;
  let userName: string;
  let userDisplayName: string;
  let excludeCredentials: { id: string; transports?: StoredCredential["transports"] }[] = [];
  let pendingUser: PendingUser | undefined;

  if (session) {
    // Adding a passkey to an existing account
    const existing = await getUserById(env, session.sub);
    if (!existing) {
      return Response.json({ error: "User not found." }, { status: 404, headers: authCorsHeaders(req, env) });
    }
    userId = existing.id;
    userName = existing.name;
    userDisplayName = existing.displayName;
    const credentials = await listCredentials(env, existing.id);
    excludeCredentials = credentials.map((c) => ({ id: c.id, transports: c.transports }));
  } else {
    // New user registration — defer user creation to verify step
    const name = body.name?.trim();
    const displayName = body.displayName?.trim() || name;
    if (!name) {
      return Response.json({ error: "Name is required." }, { status: 400, headers: authCorsHeaders(req, env) });
    }

    const existingByName = await getUserByName(env, name);
    if (existingByName) {
      return Response.json({ error: "Registration failed." }, { status: 400, headers: authCorsHeaders(req, env) });
    }

    userId = randomUserId();
    userName = name;
    userDisplayName = displayName!;
    pendingUser = { id: userId, name, displayName: userDisplayName };
  }

  const rpID = getRpId(origin!);

  const options = await generateRegistrationOptions({
    rpName: "Zane",
    rpID,
    userID: base64UrlDecode(userId),
    userName,
    userDisplayName,
    attestationType: "none",
    timeout: CHALLENGE_TTL_MS,
    excludeCredentials,
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "required",
    },
  });

  const stored = await setChallenge(env, options.challenge, {
    type: "registration",
    userId: session ? userId : undefined,
    pendingUser,
  });
  if (!stored) {
    return Response.json({ error: "Failed to persist challenge." }, { status: 500, headers: authCorsHeaders(req, env) });
  }

  return Response.json(options, { status: 200, headers: authCorsHeaders(req, env) });
}

async function handleRegisterVerify(req: Request, env: AuthEnv): Promise<Response> {
  const body = (await req.json()) as RegisterVerifyRequest;
  if (!body?.credential) {
    return Response.json({ error: "Invalid payload." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const origin = req.headers.get("origin");
  if (!isAllowedOrigin(origin, env)) {
    return Response.json({ error: "Origin not allowed." }, { status: 403, headers: authCorsHeaders(req, env) });
  }

  // Extract and consume the challenge before verification
  const clientDataB64 = body.credential.response.clientDataJSON;
  const clientData = JSON.parse(new TextDecoder().decode(base64UrlDecode(clientDataB64))) as { challenge?: string };
  if (!clientData.challenge) {
    return Response.json({ error: "Missing challenge." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const challengeRecord = await consumeChallenge(env, clientData.challenge, "registration");
  if (!challengeRecord) {
    return Response.json({ error: "Registration challenge expired." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const rpID = getRpId(origin!);

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.credential,
      expectedChallenge: challengeRecord.value,
      expectedOrigin: origin!,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch {
    return Response.json(
      { error: "Registration verification failed." },
      { status: 400, headers: authCorsHeaders(req, env) }
    );
  }

  if (!verification.verified || !verification.registrationInfo) {
    return Response.json({ error: "Registration not verified." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  // Resolve the user: existing account (adding passkey) or new registration
  let user: StoredUser;
  if (challengeRecord.userId) {
    const existing = await getUserById(env, challengeRecord.userId);
    if (!existing) {
      return Response.json({ error: "User not found." }, { status: 404, headers: authCorsHeaders(req, env) });
    }
    user = existing;
  } else if (challengeRecord.pendingUser) {
    // Re-check uniqueness in case of a race between two concurrent registrations
    const existingByName = await getUserByName(env, challengeRecord.pendingUser.name);
    if (existingByName) {
      return Response.json({ error: "Registration failed." }, { status: 400, headers: authCorsHeaders(req, env) });
    }
    user = await createUser(env, challengeRecord.pendingUser.name, challengeRecord.pendingUser.displayName);
  } else {
    return Response.json({ error: "Invalid challenge record." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const info = verification.registrationInfo;
  const credentialId = info.credential.id;
  const existingCredentials = await listCredentials(env, user.id);
  const existing = existingCredentials.find((credential) => credential.id === credentialId);

  if (!existing) {
    await upsertCredential(env, {
      id: credentialId,
      userId: user.id,
      publicKey: base64UrlEncode(info.credential.publicKey),
      counter: info.credential.counter,
      transports: body.credential.response.transports as AuthenticatorTransport[] | undefined,
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp ?? false,
    });
  }

  const session = await createSession(env, user);
  return Response.json(
    {
      verified: true,
      token: session.token,
      refreshToken: session.refreshToken,
      user: { id: user.id, name: user.name },
    },
    { status: 200, headers: authCorsHeaders(req, env) }
  );
}

async function handleLoginOptions(req: Request, env: AuthEnv): Promise<Response> {
  const body = (await req.json()) as LoginOptionsRequest;
  const username = body.username?.trim();
  if (!username) {
    return Response.json({ error: "Username is required." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const user = await getUserByName(env, username);
  if (!user) {
    return Response.json({ error: "Invalid credentials." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const credentials = await listCredentials(env, user.id);
  if (credentials.length === 0) {
    return Response.json({ error: "Invalid credentials." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const origin = req.headers.get("origin");
  if (!isAllowedOrigin(origin, env)) {
    return Response.json({ error: "Origin not allowed." }, { status: 403, headers: authCorsHeaders(req, env) });
  }

  const rpID = getRpId(origin!);

  const allowCredentials = credentials.map((credential) => ({
    id: credential.id,
    transports: credential.transports,
  }));

  const options = await generateAuthenticationOptions({
    rpID,
    timeout: CHALLENGE_TTL_MS,
    allowCredentials,
    userVerification: "required",
  });

  const stored = await setChallenge(env, options.challenge, { type: "authentication", userId: user.id });
  if (!stored) {
    return Response.json({ error: "Failed to persist challenge." }, { status: 500, headers: authCorsHeaders(req, env) });
  }

  return Response.json(options, { status: 200, headers: authCorsHeaders(req, env) });
}

async function handleLoginVerify(req: Request, env: AuthEnv): Promise<Response> {
  const body = (await req.json()) as LoginVerifyRequest;
  if (!body?.credential) {
    return Response.json({ error: "Invalid payload." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const origin = req.headers.get("origin");
  if (!isAllowedOrigin(origin, env)) {
    return Response.json({ error: "Origin not allowed." }, { status: 403, headers: authCorsHeaders(req, env) });
  }

  const credential = await getCredential(env, body.credential.id);
  if (!credential) {
    return Response.json({ error: "Unknown credential." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const user = await getUserById(env, credential.userId);
  if (!user) {
    return Response.json({ error: "User not found." }, { status: 404, headers: authCorsHeaders(req, env) });
  }

  // Extract challenge from clientDataJSON to consume the stored record
  const clientDataB64 = body.credential.response.clientDataJSON;
  const clientData = JSON.parse(new TextDecoder().decode(base64UrlDecode(clientDataB64))) as { challenge?: string };
  if (!clientData.challenge) {
    return Response.json({ error: "Missing challenge." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const challengeRecord = await consumeChallenge(env, clientData.challenge, "authentication");
  if (!challengeRecord) {
    return Response.json(
      { error: "Authentication challenge expired." },
      { status: 400, headers: authCorsHeaders(req, env) }
    );
  }

  const rpID = getRpId(origin!);

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: body.credential,
      expectedChallenge: challengeRecord.value,
      expectedOrigin: origin!,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: credential.id,
        publicKey: base64UrlDecode(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports,
      },
    });
  } catch {
    return Response.json(
      { error: "Authentication verification failed." },
      { status: 400, headers: authCorsHeaders(req, env) }
    );
  }

  if (!verification.verified || !verification.authenticationInfo) {
    return Response.json({ error: "Authentication not verified." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  await updateCounter(env, credential.id, verification.authenticationInfo.newCounter);

  const session = await createSession(env, user);
  return Response.json(
    {
      verified: true,
      token: session.token,
      refreshToken: session.refreshToken,
      user: { id: user.id, name: user.name },
    },
    { status: 200, headers: authCorsHeaders(req, env) }
  );
}

const DEVICE_CODE_POLL_INTERVAL = 5;

async function handleDeviceCode(req: Request, env: AuthEnv): Promise<Response> {
  let codes: { deviceCode: string; userCode: string };
  try {
    codes = await createDeviceCode(env);
  } catch {
    return Response.json({ error: "Failed to create device code." }, { status: 500, headers: authCorsHeaders(req, env) });
  }

  const origin = env.PASSKEY_ORIGIN ?? "";
  return Response.json(
    {
      ...codes,
      verificationUrl: `${origin}/device`,
      expiresIn: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      interval: DEVICE_CODE_POLL_INTERVAL,
    },
    { status: 200, headers: authCorsHeaders(req, env) }
  );
}

async function handleDeviceToken(req: Request, env: AuthEnv): Promise<Response> {
  const body = (await req.json()) as { deviceCode?: string };
  if (!body?.deviceCode) {
    return Response.json({ error: "deviceCode is required." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const status = await pollDeviceCode(env, body.deviceCode);
  if (status !== "authorised") {
    return Response.json({ status: status ?? "expired" }, { status: 200, headers: authCorsHeaders(req, env) });
  }

  // Check the secret before consuming, so the code survives retries if Orbit is misconfigured.
  const anchorSecret = env.ZANE_ANCHOR_JWT_SECRET?.trim();
  if (!anchorSecret) {
    return Response.json({ error: "Anchor secret not configured on Orbit." }, { status: 503, headers: authCorsHeaders(req, env) });
  }

  const userId = await consumeDeviceCode(env, body.deviceCode);
  if (!userId) {
    return Response.json({ status: "expired" }, { status: 200, headers: authCorsHeaders(req, env) });
  }

  return Response.json(
    { status: "authorised", userId, anchorJwtSecret: anchorSecret },
    { status: 200, headers: authCorsHeaders(req, env) }
  );
}

async function handleDeviceAuthorise(req: Request, env: AuthEnv): Promise<Response> {
  const session = await verifySession(req, env);
  if (!session) {
    return Response.json({ error: "Authentication required." }, { status: 401, headers: authCorsHeaders(req, env) });
  }

  const body = (await req.json()) as { userCode?: string };
  if (!body?.userCode) {
    return Response.json({ error: "userCode is required." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  if (!(await authoriseDeviceCode(env, body.userCode.toUpperCase().trim(), session.sub))) {
    return Response.json({ error: "Code expired or not found." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  return Response.json({ ok: true }, { status: 200, headers: authCorsHeaders(req, env) });
}

async function handleRefresh(req: Request, env: AuthEnv): Promise<Response> {
  let body: { refreshToken?: string };
  try {
    body = (await req.json()) as { refreshToken?: string };
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400, headers: authCorsHeaders(req, env) });
  }
  if (!body?.refreshToken) {
    return Response.json({ error: "refreshToken is required." }, { status: 400, headers: authCorsHeaders(req, env) });
  }

  const result = await refreshSession(env, body.refreshToken);
  if (!result) {
    return Response.json({ error: "Invalid or expired refresh token." }, { status: 401, headers: authCorsHeaders(req, env) });
  }

  return Response.json(
    { token: result.tokens.token, refreshToken: result.tokens.refreshToken, user: result.user },
    { status: 200, headers: authCorsHeaders(req, env) }
  );
}

async function handleLogout(req: Request, env: AuthEnv): Promise<Response> {
  const session = await verifySession(req, env);
  if (session) {
    await revokeSession(env, session.jti);
  }
  return new Response(null, { status: 204, headers: authCorsHeaders(req, env) });
}

export async function handleAuthRequest(req: Request, env: AuthEnv): Promise<Response | null> {
  const url = new URL(req.url);
  if (!url.pathname.startsWith("/auth/")) {
    return null;
  }

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: authCorsHeaders(req, env) });
  }

  if (url.pathname === "/auth/session" && req.method === "GET") {
    return await handleSession(req, env);
  }

  if (url.pathname === "/auth/register/options" && req.method === "POST") {
    return await handleRegisterOptions(req, env);
  }

  if (url.pathname === "/auth/register/verify" && req.method === "POST") {
    return await handleRegisterVerify(req, env);
  }

  if (url.pathname === "/auth/login/options" && req.method === "POST") {
    return await handleLoginOptions(req, env);
  }

  if (url.pathname === "/auth/login/verify" && req.method === "POST") {
    return await handleLoginVerify(req, env);
  }

  if (url.pathname === "/auth/refresh" && req.method === "POST") {
    return await handleRefresh(req, env);
  }

  if (url.pathname === "/auth/logout" && req.method === "POST") {
    return await handleLogout(req, env);
  }

  if (url.pathname === "/auth/device/code" && req.method === "POST") {
    return await handleDeviceCode(req, env);
  }

  if (url.pathname === "/auth/device/token" && req.method === "POST") {
    return await handleDeviceToken(req, env);
  }

  if (url.pathname === "/auth/device/authorise" && req.method === "POST") {
    return await handleDeviceAuthorise(req, env);
  }

  return new Response("Not found", { status: 404, headers: authCorsHeaders(req, env) });
}
