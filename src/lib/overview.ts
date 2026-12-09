import type { SupabaseClient } from "@supabase/supabase-js";

export type Overview = {
  totals: { contacts: number; opportunities: number; appointments: number };
  byLocation: { location_id: string; contacts: number }[];
  statuses: Record<string, number>;
  recentEvents: {
    received_at: string;
    event_type: string;
    location_id: string | null;
    status: string;
    attempts: number;
  }[];
};

const count = async (db: SupabaseClient, table: string): Promise<number> => {
  const { count: n, error } = await db
    .from(table)
    .select("*", { count: "exact", head: true })
    .is("deleted_at", null);
  if (error) throw new Error(`${table}: ${error.message}`);
  return n ?? 0;
};

/** Counts and the latest events. Contains no contact details: no names, emails or phone numbers. */
export async function getOverview(db: SupabaseClient): Promise<Overview> {
  const [contacts, opportunities, appointments] = await Promise.all([
    count(db, "ghl_contacts"),
    count(db, "ghl_opportunities"),
    count(db, "ghl_appointments"),
  ]);

  const { data: events, error } = await db
    .from("ghl_events")
    .select("received_at,event_type,location_id,status,attempts")
    .order("received_at", { ascending: false })
    .limit(25);
  if (error) throw new Error(`ghl_events: ${error.message}`);

  const { data: locs, error: locErr } = await db
    .from("ghl_contacts")
    .select("location_id")
    .is("deleted_at", null)
    .limit(50000);
  if (locErr) throw new Error(`ghl_contacts: ${locErr.message}`);
  const perLocation = new Map<string, number>();
  for (const r of locs ?? []) {
    perLocation.set(r.location_id, (perLocation.get(r.location_id) ?? 0) + 1);
  }

  const statuses: Record<string, number> = {};
  for (const e of events ?? []) statuses[e.status] = (statuses[e.status] ?? 0) + 1;

  return {
    totals: { contacts, opportunities, appointments },
    byLocation: [...perLocation].map(([location_id, contacts]) => ({ location_id, contacts })),
    statuses,
    recentEvents: (events ?? []) as Overview["recentEvents"],
  };
}
