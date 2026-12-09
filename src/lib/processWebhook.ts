import { createHash } from "node:crypto";
import { verifyGhlSignature } from "./ghl/verify";
import { planEvent } from "./ghl/mapEvent";
import type { Store } from "./types";

export type ProcessInput = {
  rawBody: Buffer | string;
  signature?: string | null;
  store: Store;
  /** Local testing only. Never true in production. */
  allowUnsigned?: boolean;
  publicKeysPem?: readonly string[];
};

export type ProcessResult = { status: number; body: Record<string, unknown> };

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/**
 * The whole webhook pipeline, free of any web framework so it can be tested directly:
 * verify signature -> parse -> plan -> claim (dedupe) -> write -> mark done.
 *
 * Status codes: 401 bad or missing signature, 400 unreadable or unusable payload,
 * 200 handled (including duplicates and event types we do not sync),
 * 500 write failed (a non-2xx so the sender can retry; the same body is then processed again).
 */
export async function processWebhook(input: ProcessInput): Promise<ProcessResult> {
  const { rawBody, store } = input;

  if (!input.allowUnsigned) {
    const v = verifyGhlSignature(rawBody, input.signature, input.publicKeysPem);
    if (!v.ok) return { status: 401, body: { ok: false, error: v.reason } };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody);
  } catch {
    return { status: 400, body: { ok: false, error: "invalid_json" } };
  }

  const plan = planEvent(payload);
  if (plan.kind === "invalid") {
    return { status: 400, body: { ok: false, error: "invalid_payload", message: plan.message } };
  }

  const hash = sha256(rawBody);
  const entityId = plan.kind === "upsert" ? plan.row.id : plan.kind === "delete" ? plan.id : null;
  let claim;
  try {
    claim = await store.claimEvent({
      hash,
      type: plan.type,
      locationId: plan.locationId,
      entityId,
    });
  } catch (err) {
    // The database is unreachable before we could even log the delivery: tell the sender to retry.
    console.error(`[ghl-sync] ${plan.type} claim failed: ${err instanceof Error ? err.message : "unknown error"}`);
    return { status: 500, body: { ok: false, error: "processing_failed" } };
  }
  if (claim.alreadyProcessed) return { status: 200, body: { ok: true, duplicate: true } };

  if (plan.kind === "ignore") {
    await store.finishEvent(hash, "ignored");
    return { status: 200, body: { ok: true, ignored: true, reason: plan.reason, type: plan.type } };
  }

  try {
    if (plan.kind === "upsert") {
      await store.upsert(plan.entity, plan.row);
    } else {
      await store.markDeleted(plan.entity, plan.locationId, plan.id, new Date().toISOString());
    }
    await store.finishEvent(hash, "processed");
    return {
      status: 200,
      body: { ok: true, entity: plan.entity, id: entityId, action: plan.kind },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(`[ghl-sync] ${plan.type} failed: ${message}`);
    try {
      await store.finishEvent(hash, "failed", message);
    } catch {
      // Keep the original failure; the status code below is what matters to the sender.
    }
    return { status: 500, body: { ok: false, error: "processing_failed" } };
  }
}
