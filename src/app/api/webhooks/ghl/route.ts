import { NextResponse } from "next/server";
import { processWebhook } from "@/lib/processWebhook";
import { createServiceClient, SupabaseStore } from "@/lib/supabaseStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/ghl
 * Point your HighLevel app (or workflow webhook) at this URL. The signature is checked against the
 * RAW body, so the body is read as text here and never re-serialised before verification.
 */
export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text();
  const allowUnsigned =
    process.env.GHL_ALLOW_UNSIGNED === "true" && process.env.NODE_ENV !== "production";

  let store: SupabaseStore;
  try {
    store = new SupabaseStore(createServiceClient());
  } catch (err) {
    console.error(`[ghl-sync] ${err instanceof Error ? err.message : "store setup failed"}`);
    return NextResponse.json({ ok: false, error: "server_not_configured" }, { status: 500 });
  }

  const result = await processWebhook({
    rawBody,
    signature: req.headers.get("x-ghl-signature"),
    store,
    allowUnsigned,
  });
  return NextResponse.json(result.body, { status: result.status });
}
