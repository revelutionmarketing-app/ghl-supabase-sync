import type { ClaimResult, Entity, EventMeta, EventStatus, Row, Store } from "./types";

type EventRow = EventMeta & { status: "received" | EventStatus; attempts: number; error?: string };

/**
 * In-memory Store with the same rules as the SQL functions in supabase/migrations.
 * Used by the unit tests and handy for trying the handler without a database.
 */
export class MemoryStore implements Store {
  events = new Map<string, EventRow>();
  tables: Record<Entity, Map<string, Row & { deleted_at?: string | null }>> = {
    contact: new Map(),
    opportunity: new Map(),
    appointment: new Map(),
  };

  async claimEvent(meta: EventMeta): Promise<ClaimResult> {
    const existing = this.events.get(meta.hash);
    if (!existing) {
      this.events.set(meta.hash, { ...meta, status: "received", attempts: 1 });
      return { claimed: true, alreadyProcessed: false };
    }
    if (existing.status === "processed" || existing.status === "ignored") {
      return { claimed: false, alreadyProcessed: true };
    }
    existing.attempts += 1;
    return { claimed: true, alreadyProcessed: false };
  }

  async upsert(entity: Entity, row: Row): Promise<void> {
    const table = this.tables[entity];
    const key = `${row.location_id}/${row.id}`;
    const current = table.get(key);
    if (!current) {
      table.set(key, { ...row, deleted_at: null });
      return;
    }
    const incoming = typeof row.ghl_updated_at === "string" ? Date.parse(row.ghl_updated_at) : NaN;
    const stored =
      typeof current.ghl_updated_at === "string" ? Date.parse(current.ghl_updated_at) : NaN;
    if (!Number.isNaN(incoming) && !Number.isNaN(stored) && incoming < stored) return; // stale
    Object.assign(current, row); // only the columns present in the row change; deleted_at is untouched
  }

  async markDeleted(entity: Entity, locationId: string, id: string, at: string): Promise<void> {
    const table = this.tables[entity];
    const key = `${locationId}/${id}`;
    const current = table.get(key);
    if (current) current.deleted_at = current.deleted_at ?? at;
    else table.set(key, { location_id: locationId, id, deleted_at: at });
  }

  async finishEvent(hash: string, status: EventStatus, error?: string): Promise<void> {
    const e = this.events.get(hash);
    if (e) {
      e.status = status;
      e.error = error;
    }
  }
}
