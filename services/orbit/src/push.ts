import { base64urlToBytes, bytesToBase64url } from "../../../shared/base64url";
import { buildPushHTTPRequest } from "@pushforge/builder";

export interface PushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushPayload {
  [key: string]: string;
  type: string;
  title: string;
  body: string;
  threadId: string;
  actionUrl: string;
}

export interface VapidKeys {
  publicKey: string; // base64url-encoded raw P-256 public key (65 bytes uncompressed)
  privateKey: string; // base64url-encoded raw P-256 private key (32 bytes)
  subject: string; // "mailto:..." VAPID contact
}

// PushForge expects a JWK; we derive it from raw base64url VAPID keys only.
function buildVapidPrivateJwkFromRaw(privateB64: string, publicB64: string) {
  const rawPrivate = base64urlToBytes(privateB64);
  const rawPublic = base64urlToBytes(publicB64);

  if (rawPrivate.length !== 32) {
    throw new Error("Invalid VAPID private key: expected 32-byte base64url string");
  }

  if (rawPublic.length !== 65 || rawPublic[0] !== 4) {
    throw new Error("Invalid VAPID public key: expected 65-byte uncompressed base64url string");
  }

  return {
    kty: "EC",
    crv: "P-256",
    x: bytesToBase64url(rawPublic.slice(1, 33)),
    y: bytesToBase64url(rawPublic.slice(33, 65)),
    d: bytesToBase64url(rawPrivate),
  };
}

/** Sends one push; true if the subscription has expired and should be dropped. */
export async function sendPush(sub: PushSubscription, payload: PushPayload, vapid: VapidKeys): Promise<boolean> {
  const { endpoint, headers, body } = await buildPushHTTPRequest({
    privateJWK: buildVapidPrivateJwkFromRaw(vapid.privateKey, vapid.publicKey),
    message: { payload, adminContact: vapid.subject, options: { ttl: 3600 } },
    subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
  });
  const response = await fetch(endpoint, { method: "POST", headers, body });
  await response.text();
  return response.status === 404 || response.status === 410;
}
