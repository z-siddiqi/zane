import type { AuthEnv } from "./env";
import type { ChallengeRecord, ChallengeType, PendingUser } from "./types";

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

interface ChallengeRow {
  user_id: string | null;
  pending_user: string | null;
}

export async function setChallenge(
  env: AuthEnv,
  challenge: string,
  opts: { type: ChallengeType; userId?: string; pendingUser?: PendingUser }
): Promise<boolean> {
  const now = Date.now();
  try {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at <= ?").bind(now),
      env.DB.prepare(
        "INSERT INTO auth_challenges (challenge, type, user_id, pending_user, expires_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(
        challenge,
        opts.type,
        opts.userId ?? null,
        opts.pendingUser ? JSON.stringify(opts.pendingUser) : null,
        now + CHALLENGE_TTL_MS
      ),
    ]);
    return true;
  } catch {
    return false;
  }
}

/** Returns the challenge at most once, and only if it is unexpired and of the expected type. */
export async function consumeChallenge(
  env: AuthEnv,
  challenge: string,
  type: ChallengeType
): Promise<ChallengeRecord | null> {
  const row = await env.DB.prepare(
    "DELETE FROM auth_challenges WHERE challenge = ? AND type = ? AND expires_at > ? RETURNING user_id, pending_user"
  )
    .bind(challenge, type, Date.now())
    .first<ChallengeRow>();
  if (!row) return null;
  return {
    value: challenge,
    userId: row.user_id ?? undefined,
    pendingUser: row.pending_user ? (JSON.parse(row.pending_user) as PendingUser) : undefined,
  };
}
