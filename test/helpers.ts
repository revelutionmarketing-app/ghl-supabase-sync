import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";

export type TestKeys = { privateKey: KeyObject; publicPem: string };

/** A throwaway Ed25519 key pair, so tests never need HighLevel's private key. */
export function newKeys(): TestKeys {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privateKey, publicPem: publicKey.export({ type: "spki", format: "pem" }).toString() };
}

export const signBody = (body: string | Buffer, keys: TestKeys): string =>
  sign(null, Buffer.from(body), keys.privateKey).toString("base64");
