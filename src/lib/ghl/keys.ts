/**
 * HighLevel's Ed25519 public keys for webhook signatures
 * (https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide).
 *
 * HighLevel rotates the signing key on 2026-12-21 at 07:30 UTC. Keep BOTH keys until that
 * moment has passed, and accept a signature that verifies against either one. After the
 * rotation, delete CURRENT_KEY_B64 and re-check the guide for the next key.
 */
const pem = (b64: string) => `-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----`;

/** Used from 2026-12-21 07:30 UTC. */
export const NEW_KEY_B64 = "MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=";
/** Used until 2026-12-21 07:30 UTC. Remove after the rotation. */
export const CURRENT_KEY_B64 = "MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=";

export const GHL_PUBLIC_KEYS_PEM: readonly string[] = [pem(NEW_KEY_B64), pem(CURRENT_KEY_B64)];
