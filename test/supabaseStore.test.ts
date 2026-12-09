import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseStore } from "@/lib/supabaseStore";

type Call = { name: string; args: Record<string, unknown> };

/** A fake client that records rpc calls, so no network or database is needed. */
function fakeClient(responder: (c: Call) => { data?: unknown; error?: { message: string } | null }) {
  const calls: Call[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const call = { name, args };
      calls.push(call);
      const r = responder(call);
      return { data: r.data ?? null, error: r.error ?? null };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

// Parse "create or replace function name(p_a text, p_b text)" out of the migration.
const sql = readFileSync("supabase/migrations/0001_init.sql", "utf8");
const signatures = new Map<string, string[]>();
for (const m of sql.matchAll(/create or replace function (\w+)\(([^)]*)\)/g)) {
  const params = m[2]!.split(",").map((s) => s.trim().split(/\s+/)[0]!).filter(Boolean);
  signatures.set(m[1]!, params);
}

describe("SupabaseStore", () => {
  it("calls the SQL functions with exactly the parameter names the migration declares", async () => {
    const { client, calls } = fakeClient((c) =>
      c.name === "ghl_claim_event" ? { data: [{ claimed: true, already_processed: false }] } : {},
    );
    const store = new SupabaseStore(client);
    await store.claimEvent({ hash: "h", type: "ContactCreate", locationId: "L", entityId: "c" });
    await store.upsert("contact", { location_id: "L", id: "c" });
    await store.upsert("opportunity", { location_id: "L", id: "o" });
    await store.upsert("appointment", { location_id: "L", id: "a" });
    await store.markDeleted("contact", "L", "c", "2026-12-09T00:00:00Z");
    await store.finishEvent("h", "failed", "boom");

    expect(calls.map((c) => c.name)).toEqual([
      "ghl_claim_event",
      "ghl_upsert_contact",
      "ghl_upsert_opportunity",
      "ghl_upsert_appointment",
      "ghl_mark_deleted",
      "ghl_finish_event",
    ]);
    for (const call of calls) {
      const declared = signatures.get(call.name);
      expect(declared, `${call.name} is declared in the migration`).toBeTruthy();
      expect(Object.keys(call.args).sort()).toEqual([...declared!].sort());
    }
  });

  it("maps the claim result to camelCase and accepts a single-object response", async () => {
    const asArray = new SupabaseStore(
      fakeClient(() => ({ data: [{ claimed: false, already_processed: true }] })).client,
    );
    expect(await asArray.claimEvent({ hash: "h", type: "t", locationId: null, entityId: null })).toEqual({
      claimed: false,
      alreadyProcessed: true,
    });
    const asObject = new SupabaseStore(
      fakeClient(() => ({ data: { claimed: true, already_processed: false } })).client,
    );
    expect((await asObject.claimEvent({ hash: "h", type: "t", locationId: null, entityId: null })).claimed).toBe(true);
  });

  it("throws on a database error so the webhook answers 500 and can be retried", async () => {
    const store = new SupabaseStore(fakeClient(() => ({ error: { message: "connection refused" } })).client);
    await expect(store.upsert("contact", { location_id: "L", id: "c" })).rejects.toThrow(/upsert contact: connection refused/);
    await expect(store.claimEvent({ hash: "h", type: "t", locationId: null, entityId: null })).rejects.toThrow(/claim event/);
  });

  it("throws on an empty claim response instead of guessing", async () => {
    const store = new SupabaseStore(fakeClient(() => ({ data: [] })).client);
    await expect(store.claimEvent({ hash: "h", type: "t", locationId: null, entityId: null })).rejects.toThrow(/empty response/);
  });
});
