import { createPublicKey } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGhlSignature } from "@/lib/ghl/verify";
import { GHL_PUBLIC_KEYS_PEM } from "@/lib/ghl/keys";
import { newKeys, signBody } from "./helpers";

describe("verifyGhlSignature", () => {
  const a = newKeys();
  const b = newKeys();
  const body = JSON.stringify({ type: "ContactCreate", locationId: "L", id: "1" });

  it("accepts a valid signature of the raw body", () => {
    expect(verifyGhlSignature(body, signBody(body, a), [a.publicPem])).toEqual({ ok: true, keyIndex: 0 });
  });

  it("accepts a Buffer body as well as a string", () => {
    expect(verifyGhlSignature(Buffer.from(body), signBody(body, a), [a.publicPem]).ok).toBe(true);
  });

  it("rejects a body changed by even one byte", () => {
    expect(verifyGhlSignature(body + " ", signBody(body, a), [a.publicPem])).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects re-serialised JSON (whitespace changes the bytes)", () => {
    const pretty = JSON.stringify(JSON.parse(body), null, 2);
    expect(verifyGhlSignature(pretty, signBody(body, a), [a.publicPem]).ok).toBe(false);
  });

  it("rejects a signature made with a different key", () => {
    expect(verifyGhlSignature(body, signBody(body, b), [a.publicPem]).ok).toBe(false);
  });

  it.each([undefined, null, "", "   ", "N/A"])("treats %j as a missing signature", (sig) => {
    expect(verifyGhlSignature(body, sig as string | null | undefined, [a.publicPem])).toEqual({
      ok: false,
      reason: "missing_signature",
    });
  });

  it("rejects garbage and wrong-length signatures without throwing", () => {
    expect(verifyGhlSignature(body, "not base64 !!!", [a.publicPem]).ok).toBe(false);
    expect(verifyGhlSignature(body, Buffer.from("short").toString("base64"), [a.publicPem]).ok).toBe(false);
  });

  it("accepts either key during a rotation and reports which one matched", () => {
    const keys = [a.publicPem, b.publicPem];
    expect(verifyGhlSignature(body, signBody(body, a), keys)).toEqual({ ok: true, keyIndex: 0 });
    expect(verifyGhlSignature(body, signBody(body, b), keys)).toEqual({ ok: true, keyIndex: 1 });
  });

  it("ships HighLevel's two real keys, both valid Ed25519 public keys", () => {
    expect(GHL_PUBLIC_KEYS_PEM).toHaveLength(2);
    for (const pem of GHL_PUBLIC_KEYS_PEM) {
      expect(createPublicKey(pem).asymmetricKeyType).toBe("ed25519");
    }
    // A forged signature must be rejected against the real keys.
    expect(verifyGhlSignature(body, signBody(body, a)).ok).toBe(false);
  });
});
