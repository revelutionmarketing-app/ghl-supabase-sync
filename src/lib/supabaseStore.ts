import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ClaimResult, Entity, EventMeta, EventStatus, Row, Store } from "./types";

/** Server-only client. The service role key bypasses row level security: never ship it to a browser. */
export function createServiceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

/** Store backed by the SQL functions in supabase/migrations/0001_init.sql. */
export class SupabaseStore implements Store {
  constructor(private readonly db: SupabaseClient) {}

  async claimEvent(meta: EventMeta): Promise<ClaimResult> {
    const { data, error } = await this.db.rpc("ghl_claim_event", {
      p_hash: meta.hash,
      p_type: meta.type,
      p_location: meta.locationId,
      p_entity_id: meta.entityId,
    });
    fail("claim event", error);
    const r = (Array.isArray(data) ? data[0] : data) as
      | { claimed: boolean; already_processed: boolean }
      | undefined;
    if (!r) throw new Error("claim event: empty response");
    return { claimed: r.claimed, alreadyProcessed: r.already_processed };
  }

  async upsert(entity: Entity, row: Row): Promise<void> {
    const { error } = await this.db.rpc(`ghl_upsert_${entity}`, { p: row });
    fail(`upsert ${entity}`, error);
  }

  async markDeleted(entity: Entity, locationId: string, id: string, at: string): Promise<void> {
    const { error } = await this.db.rpc("ghl_mark_deleted", {
      p_entity: entity,
      p_location: locationId,
      p_id: id,
      p_at: at,
    });
    fail(`delete ${entity}`, error);
  }

  async finishEvent(hash: string, status: EventStatus, errorText?: string): Promise<void> {
    const { error } = await this.db.rpc("ghl_finish_event", {
      p_hash: hash,
      p_status: status,
      p_error: errorText ?? null,
    });
    fail("finish event", error);
  }
}
