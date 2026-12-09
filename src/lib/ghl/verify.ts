import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { GHL_PUBLIC_KEYS_PEM } from "./keys";

export type VerifyResult =
  | { ok: true; keyIndex: number }
  | { ok: false; reason: "missing_signature" | "bad_signature" };

const keyCache = new Map<string, KeyObject>();
const toKey = (pem: string): KeyObject => {
  let k = keyCache.get(pem);
  if (!k) {
    k = createPublicKey(pem);
    keyCache.set(pem, k);
  }
  return k;
};

/**
 * Verify the X-GHL-Signature header: a base64 Ed25519 signature of the RAW request body.
 * Pass the exact bytes received. Re-serialising parsed JSON changes the bytes and fails.
 * Accepts a signature made with any of the given keys (needed during key rotation).
 */
export function verifyGhlSignature(
  rawBody: Buffer | string,
  signature: string | null | undefined,
  publicKeysPem: readonly string[] = GHL_PUBLIC_KEYS_PEM,
): VerifyResult {
  if (!signature || signature.trim() === "" || signature === "N/A") {
    return { ok: false, reason: "missing_signature" };
  }
  const sig = Buffer.from(signature.trim(), "base64");
  // An Ed25519 signature is always 64 bytes; anything else cannot be valid.
  if (sig.length !== 64) return { ok: false, reason: "bad_signature" };

  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  for (let i = 0; i < publicKeysPem.length; i++) {
    try {
      if (verify(null, body, toKey(publicKeysPem[i]!), sig)) return { ok: true, keyIndex: i };
    } catch {
      // Try the next key.
    }
  }
  return { ok: false, reason: "bad_signature" };
}
