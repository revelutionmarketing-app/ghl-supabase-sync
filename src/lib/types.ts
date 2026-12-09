export type Entity = "contact" | "opportunity" | "appointment";

/** A snake_case database row. Only the columns present in the webhook are included. */
export type Row = Record<string, unknown> & { location_id: string; id: string };

export type EventMeta = {
  hash: string;
  type: string;
  locationId: string | null;
  entityId: string | null;
};

export type ClaimResult = { claimed: boolean; alreadyProcessed: boolean };
export type EventStatus = "processed" | "ignored" | "failed";

/** Everything the webhook handler needs from a database. Implemented for Supabase and in memory. */
export interface Store {
  /** Record that this exact body arrived. claimed=false + alreadyProcessed=true means skip it. */
  claimEvent(meta: EventMeta): Promise<ClaimResult>;
  /** Insert or update by (location_id, id). Only columns present in the row change. Stale updates are skipped. */
  upsert(entity: Entity, row: Row): Promise<void>;
  /** Soft delete. Never resurrected by a later (out of order) create or update. */
  markDeleted(entity: Entity, locationId: string, id: string, at: string): Promise<void>;
  finishEvent(hash: string, status: EventStatus, error?: string): Promise<void>;
}
