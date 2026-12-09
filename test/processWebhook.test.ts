import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/memoryStore";
import { processWebhook } from "@/lib/processWebhook";
import type { Entity, Row } from "@/lib/types";
import { appointmentCreate, contactCreate, opportunityCreate } from "./fixtures/ghl";
import { newKeys, signBody, type TestKeys } from "./helpers";

let keys: TestKeys;
let store: MemoryStore;
beforeEach(() => {
  keys = newKeys();
  store = new MemoryStore();
});

const send = (payload: unknown, opts: { sign?: boolean; body?: string } = {}) => {
  const rawBody = opts.body ?? JSON.stringify(payload);
  return processWebhook({
    rawBody,
    signature: opts.sign === false ? null : signBody(rawBody, keys),
    store,
    publicKeysPem: [keys.publicPem],
  });
};

const contact = (id: string) => store.tables.contact.get(`${contactCreate.locationId}/${id}`);

describe("processWebhook", () => {
  it("stores a signed ContactCreate and answers 200", async () => {
    const res = await send(contactCreate);
    expect(res).toEqual({ status: 200, body: { ok: true, entity: "contact", id: contactCreate.id, action: "upsert" } });
    expect(contact(contactCreate.id)).toMatchObject({ email: "JohnDeo@gmail.comm", first_name: "John" });
    expect([...store.events.values()][0]).toMatchObject({ status: "processed", type: "ContactCreate" });
  });

  it("stores opportunities and appointments too", async () => {
    expect((await send(opportunityCreate)).status).toBe(200);
    expect((await send(appointmentCreate)).status).toBe(200);
    expect(store.tables.opportunity.size).toBe(1);
    expect(store.tables.appointment.size).toBe(1);
  });

  it("rejects an unsigned request with 401 and writes nothing", async () => {
    const res = await send(contactCreate, { sign: false });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ ok: false, error: "missing_signature" });
    expect(store.tables.contact.size).toBe(0);
    expect(store.events.size).toBe(0);
  });

  it("rejects a forged signature with 401", async () => {
    const forged = processWebhook({
      rawBody: JSON.stringify(contactCreate),
      signature: signBody(JSON.stringify(contactCreate), newKeys()),
      store,
      publicKeysPem: [keys.publicPem],
    });
    expect((await forged).status).toBe(401);
    expect(store.tables.contact.size).toBe(0);
  });

  it("rejects a body altered after signing", async () => {
    const original = JSON.stringify(contactCreate);
    const res = await processWebhook({
      rawBody: original.replace("John", "Evil"),
      signature: signBody(original, keys),
      store,
      publicKeysPem: [keys.publicPem],
    });
    expect(res.status).toBe(401);
    expect(store.tables.contact.size).toBe(0);
  });

  it("answers 400 for signed but unreadable JSON", async () => {
    const res = await send(null, { body: "{not json" });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: "invalid_json" });
  });

  it("answers 400 for a payload without type, locationId or id", async () => {
    const res = await send({ type: "ContactCreate", id: "x" });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: "invalid_payload" });
    expect(store.events.size).toBe(0);
  });

  it("accepts and logs event types it does not sync", async () => {
    const res = await send({ type: "InvoiceCreate", locationId: "L", id: "i1" });
    expect(res).toMatchObject({ status: 200, body: { ok: true, ignored: true } });
    expect([...store.events.values()][0]?.status).toBe("ignored");
  });

  it("treats a repeated delivery of the same body as a duplicate", async () => {
    await send(contactCreate);
    const again = await send(contactCreate);
    expect(again).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(store.events.size).toBe(1);
  });

  it("keeps the newest data when events arrive out of order", async () => {
    const newer = { ...contactCreate, type: "ContactUpdate", email: "new@example.com", dateUpdated: "2026-12-02T10:00:00Z" };
    const older = { ...contactCreate, type: "ContactUpdate", email: "old@example.com", dateUpdated: "2026-12-01T10:00:00Z" };
    await send(newer);
    await send(older);
    expect(contact(contactCreate.id)?.email).toBe("new@example.com");
  });

  it("applies a partial update without blanking other fields", async () => {
    await send(contactCreate);
    await send({ type: "ContactTagUpdate", locationId: contactCreate.locationId, id: contactCreate.id, tags: ["vip"] });
    expect(contact(contactCreate.id)).toMatchObject({ tags: ["vip"], email: "JohnDeo@gmail.comm", first_name: "John" });
  });

  it("soft deletes and does not resurrect on a late update", async () => {
    await send(contactCreate);
    await send({ type: "ContactDelete", locationId: contactCreate.locationId, id: contactCreate.id });
    expect(contact(contactCreate.id)?.deleted_at).toBeTruthy();
    await send({ ...contactCreate, type: "ContactUpdate", dateUpdated: "2030-01-01T00:00:00Z" });
    expect(contact(contactCreate.id)?.deleted_at).toBeTruthy();
  });

  it("keeps two locations apart even when the ids collide", async () => {
    await send(contactCreate);
    await send({ ...contactCreate, locationId: "otherLocation" });
    expect(store.tables.contact.size).toBe(2);
  });

  it("answers 500 when the write fails, then finishes the job on the retry", async () => {
    let failing = true;
    const original = store.upsert.bind(store);
    store.upsert = async (entity: Entity, row: Row) => {
      if (failing) throw new Error("database down");
      return original(entity, row);
    };

    const first = await send(contactCreate);
    expect(first).toEqual({ status: 500, body: { ok: false, error: "processing_failed" } });
    expect([...store.events.values()][0]).toMatchObject({ status: "failed", error: "database down" });

    failing = false;
    const retry = await send(contactCreate); // the sender retries the same body
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ ok: true, action: "upsert" });
    expect(contact(contactCreate.id)).toBeTruthy();
    expect([...store.events.values()][0]).toMatchObject({ status: "processed", attempts: 2 });
  });

  it("answers 500 (not an unhandled crash) when the database is down at the first step", async () => {
    store.claimEvent = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    const res = await send(contactCreate);
    expect(res).toEqual({ status: 500, body: { ok: false, error: "processing_failed" } });
  });

  it("never leaks the database error text in the response", async () => {
    store.upsert = async () => {
      throw new Error("password authentication failed for user postgres");
    };
    const res = await send(contactCreate);
    expect(JSON.stringify(res.body)).not.toContain("password");
  });

  it("skips signature checking only when allowUnsigned is set", async () => {
    const res = await processWebhook({ rawBody: JSON.stringify(contactCreate), store, allowUnsigned: true });
    expect(res.status).toBe(200);
  });
});
