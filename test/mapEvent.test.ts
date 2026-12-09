import { describe, expect, it } from "vitest";
import { planEvent } from "@/lib/ghl/mapEvent";
import { appointmentCreate, contactCreate, opportunityCreate } from "./fixtures/ghl";

describe("planEvent", () => {
  it("maps the documented ContactCreate example", () => {
    const plan = planEvent(contactCreate);
    expect(plan.kind).toBe("upsert");
    if (plan.kind !== "upsert") return;
    expect(plan.entity).toBe("contact");
    expect(plan.row).toMatchObject({
      location_id: "ve9EPM428h8vShlRW1KT",
      id: "nmFmQEsNgz6AVpgLVUJ0",
      email: "JohnDeo@gmail.comm",
      phone: "+919509597501",
      first_name: "John",
      last_name: "Deo",
      company_name: "Loram ipsum",
      tags: ["id magna sed Lorem", "Duis dolor commodo aliqua"],
      dnd: true,
      assigned_to: "nmFmQEsNgz6AVpgLVUJ0",
      postal_code: "452001",
      ghl_created_at: "2021-11-26T12:41:02.193Z",
      ghl_updated_at: "2021-11-26T12:41:03.193Z",
      date_of_birth: "2000-01-05T00:00:00.000Z",
    });
    expect(plan.row.custom_fields).toEqual([{ id: "BcdmQEsNgz6AVpgLVUJ0", value: "XYZ Corp" }]);
    expect(plan.row.additional_phones).toEqual([{ phone: "+919509597502", phoneLabel: "Work" }]);
    expect(plan.row.raw).toEqual(contactCreate);
  });

  it("maps the documented OpportunityCreate example", () => {
    const plan = planEvent(opportunityCreate);
    expect(plan).toMatchObject({ kind: "upsert", entity: "opportunity" });
    if (plan.kind !== "upsert") return;
    expect(plan.row).toMatchObject({
      id: "wWhVuzqpRuOA1ZVWi4FC",
      contact_id: "cJAWDskpkJHbRbhAT7bs",
      monetary_value: 40,
      pipeline_id: "VDm7RPYC2GLUvdpKmBfC",
      pipeline_stage_id: "e93ba61a-53b3-45e7-985a-c7732dbcdb69",
      status: "open",
    });
  });

  it("maps the documented AppointmentCreate example from the nested object", () => {
    const plan = planEvent(appointmentCreate);
    expect(plan).toMatchObject({ kind: "upsert", entity: "appointment", locationId: "0007BWpSzSwfiuSl0tR2" });
    if (plan.kind !== "upsert") return;
    expect(plan.row).toMatchObject({
      id: "0007BWpSzSwfiuSl0tR2",
      contact_id: "9NkT25Vor1v4aQatFsv2",
      calendar_id: "BqTwX8QFwXzpegMve9EQ",
      status: "confirmed",
      assigned_user_id: "YlWd2wuCAZQzh2cH1fVZ",
      start_time: "2023-09-25T10:30:00.000Z", // +05:30 offset normalised to UTC
    });
    expect(plan.row.users).toEqual(["YlWd2wuCAZQzh2cH1fVZ", "9NkT25Vor1v4aQatFsv2"]);
  });

  it("maps only the fields present, so a partial update cannot blank other columns", () => {
    const plan = planEvent({ type: "ContactTagUpdate", locationId: "L", id: "c1", tags: ["vip"] });
    expect(plan.kind).toBe("upsert");
    if (plan.kind !== "upsert") return;
    expect(Object.keys(plan.row).sort()).toEqual(["id", "location_id", "raw", "tags"]);
  });

  it("keeps an explicit null and turns empty strings into null", () => {
    const plan = planEvent({ type: "ContactUpdate", locationId: "L", id: "c1", email: null, phone: "  ", city: "Pretoria" });
    if (plan.kind !== "upsert") throw new Error("expected upsert");
    expect(plan.row.email).toBeNull();
    expect(plan.row.phone).toBeNull();
    expect(plan.row.city).toBe("Pretoria");
  });

  it("nulls an unparseable date or number instead of failing the whole event", () => {
    const plan = planEvent({ type: "OpportunityUpdate", locationId: "L", id: "o1", dateUpdated: "yesterday-ish", monetaryValue: "abc" });
    if (plan.kind !== "upsert") throw new Error("expected upsert");
    expect(plan.row.ghl_updated_at).toBeNull();
    expect(plan.row.monetary_value).toBeNull();
  });

  it("accepts a numeric monetary value sent as a string", () => {
    const plan = planEvent({ type: "OpportunityUpdate", locationId: "L", id: "o1", monetaryValue: "1250.5" });
    if (plan.kind !== "upsert") throw new Error("expected upsert");
    expect(plan.row.monetary_value).toBe(1250.5);
  });

  it.each(["ContactDelete", "OpportunityDelete", "AppointmentDelete"])("%s becomes a delete by id", (type) => {
    const body = type === "AppointmentDelete"
      ? { type, locationId: "L", appointment: { id: "x1" } }
      : { type, locationId: "L", id: "x1" };
    expect(planEvent(body)).toMatchObject({ kind: "delete", locationId: "L", id: "x1" });
  });

  it("ignores event types it does not sync", () => {
    expect(planEvent({ type: "InvoiceCreate", locationId: "L", id: "i1" })).toMatchObject({
      kind: "ignore",
      type: "InvoiceCreate",
    });
  });

  it.each([
    ["not an object", "hello"],
    ["no type", { locationId: "L", id: "1" }],
    ["no locationId", { type: "ContactCreate", id: "1" }],
    ["no id", { type: "ContactCreate", locationId: "L" }],
    ["appointment without nested id", { type: "AppointmentCreate", locationId: "L", appointment: {} }],
    ["appointment missing object", { type: "AppointmentCreate", locationId: "L" }],
  ])("rejects a payload with %s", (_label, body) => {
    expect(planEvent(body).kind).toBe("invalid");
  });
});
