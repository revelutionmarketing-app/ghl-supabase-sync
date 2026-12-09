import { z } from "zod";
import type { Entity, Row } from "../types";

type Kind = "text" | "bool" | "date" | "num" | "textarr" | "json";
type Column = readonly [db: string, key: string, kind: Kind];

const CONTACT_COLUMNS: readonly Column[] = [
  ["email", "email", "text"],
  ["phone", "phone", "text"],
  ["first_name", "firstName", "text"],
  ["last_name", "lastName", "text"],
  ["name", "name", "text"],
  ["company_name", "companyName", "text"],
  ["source", "source", "text"],
  ["tags", "tags", "textarr"],
  ["assigned_to", "assignedTo", "text"],
  ["dnd", "dnd", "bool"],
  ["country", "country", "text"],
  ["city", "city", "text"],
  ["state", "state", "text"],
  ["postal_code", "postalCode", "text"],
  ["address1", "address1", "text"],
  ["website", "website", "text"],
  ["date_of_birth", "dateOfBirth", "date"],
  ["additional_emails", "additionalEmails", "json"],
  ["additional_phones", "additionalPhones", "json"],
  ["custom_fields", "customFields", "json"],
  ["ghl_created_at", "dateAdded", "date"],
  ["ghl_updated_at", "dateUpdated", "date"],
];

const OPPORTUNITY_COLUMNS: readonly Column[] = [
  ["contact_id", "contactId", "text"],
  ["name", "name", "text"],
  ["monetary_value", "monetaryValue", "num"],
  ["pipeline_id", "pipelineId", "text"],
  ["pipeline_stage_id", "pipelineStageId", "text"],
  ["status", "status", "text"],
  ["source", "source", "text"],
  ["assigned_to", "assignedTo", "text"],
  ["ghl_created_at", "dateAdded", "date"],
  ["ghl_updated_at", "dateUpdated", "date"],
];

const APPOINTMENT_COLUMNS: readonly Column[] = [
  ["contact_id", "contactId", "text"],
  ["calendar_id", "calendarId", "text"],
  ["title", "title", "text"],
  ["status", "appointmentStatus", "text"],
  ["assigned_user_id", "assignedUserId", "text"],
  ["address", "address", "text"],
  ["notes", "notes", "text"],
  ["source", "source", "text"],
  ["group_id", "groupId", "text"],
  ["users", "users", "json"],
  ["start_time", "startTime", "date"],
  ["end_time", "endTime", "date"],
  ["ghl_created_at", "dateAdded", "date"],
  ["ghl_updated_at", "dateUpdated", "date"],
];

const COLUMNS: Record<Entity, readonly Column[]> = {
  contact: CONTACT_COLUMNS,
  opportunity: OPPORTUNITY_COLUMNS,
  appointment: APPOINTMENT_COLUMNS,
};

const envelope = z.looseObject({ type: z.string().min(1), locationId: z.string().min(1) });
const withId = z.looseObject({ id: z.string().min(1) });

export type Plan =
  | { kind: "upsert"; entity: Entity; type: string; locationId: string; row: Row }
  | { kind: "delete"; entity: Entity; type: string; locationId: string; id: string }
  | { kind: "ignore"; type: string; locationId: string; reason: string }
  | { kind: "invalid"; message: string };

function entityOf(type: string): Entity | null {
  if (type.startsWith("Contact")) return "contact";
  if (type.startsWith("Opportunity")) return "opportunity";
  if (type.startsWith("Appointment")) return "appointment";
  return null;
}

const emptyToNull = (s: string) => (s.trim() === "" ? null : s.trim());

function convert(value: unknown, kind: Kind): unknown {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "text":
      if (typeof value === "string") return emptyToNull(value);
      if (typeof value === "number" || typeof value === "boolean") return String(value);
      return null;
    case "bool":
      return typeof value === "boolean" ? value : null;
    case "num": {
      const n = typeof value === "string" ? Number(value) : value;
      return typeof n === "number" && Number.isFinite(n) ? n : null;
    }
    case "date": {
      if (typeof value !== "string" && typeof value !== "number") return null;
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    case "textarr":
      return Array.isArray(value) ? value.map((v) => String(v)) : null;
    case "json":
      return value;
  }
}

/**
 * Work out what a webhook means. Only the fields present in the payload are mapped, so a partial
 * update (for example a tag change) never blanks the columns it did not mention.
 */
export function planEvent(payload: unknown): Plan {
  const env = envelope.safeParse(payload);
  if (!env.success) {
    return { kind: "invalid", message: "payload needs a string 'type' and 'locationId'" };
  }
  const { type, locationId } = env.data;
  const entity = entityOf(type);
  if (!entity) return { kind: "ignore", type, locationId, reason: "event type not synced" };

  const source: Record<string, unknown> =
    entity === "appointment"
      ? ((env.data as Record<string, unknown>).appointment as Record<string, unknown>) ?? {}
      : (env.data as Record<string, unknown>);

  const idCheck = withId.safeParse(source);
  if (!idCheck.success) {
    return { kind: "invalid", message: `${type} payload has no string 'id'` };
  }
  const id = idCheck.data.id;

  if (type.endsWith("Delete")) return { kind: "delete", entity, type, locationId, id };

  const row: Row = { location_id: locationId, id, raw: payload };
  for (const [db, key, kind] of COLUMNS[entity]) {
    if (Object.prototype.hasOwnProperty.call(source, key)) row[db] = convert(source[key], kind);
  }
  return { kind: "upsert", entity, type, locationId, row };
}
