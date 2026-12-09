#!/usr/bin/env node
// Send one of HighLevel's documented example events to a running instance.
//   node scripts/send-sample.mjs http://localhost:3000/api/webhooks/ghl contact|opportunity|appointment
// The dev server must be started with GHL_ALLOW_UNSIGNED=true (ignored in production builds),
// because this script cannot sign requests with HighLevel's private key.

const samples = {
  contact: {
    type: "ContactCreate",
    locationId: "ve9EPM428h8vShlRW1KT",
    id: "nmFmQEsNgz6AVpgLVUJ0",
    firstName: "John",
    lastName: "Deo",
    name: "John Deo",
    email: "john.deo@example.com",
    phone: "+27821234567",
    tags: ["web form", "kitchen"],
    source: "website form",
    dateAdded: "2026-12-09T08:00:00.000Z",
    dateUpdated: "2026-12-09T08:00:01.000Z",
  },
  opportunity: {
    type: "OpportunityCreate",
    locationId: "ve9EPM428h8vShlRW1KT",
    id: "wWhVuzqpRuOA1ZVWi4FC",
    contactId: "nmFmQEsNgz6AVpgLVUJ0",
    name: "Kitchen refit",
    monetaryValue: 4200,
    pipelineId: "VDm7RPYC2GLUvdpKmBfC",
    pipelineStageId: "e93ba61a-53b3-45e7-985a-c7732dbcdb69",
    status: "open",
    dateAdded: "2026-12-09T08:05:00.000Z",
  },
  appointment: {
    type: "AppointmentCreate",
    locationId: "ve9EPM428h8vShlRW1KT",
    appointment: {
      id: "0007BWpSzSwfiuSl0tR2",
      contactId: "nmFmQEsNgz6AVpgLVUJ0",
      calendarId: "BqTwX8QFwXzpegMve9EQ",
      title: "Site visit",
      appointmentStatus: "confirmed",
      startTime: "2026-12-12T09:00:00+02:00",
      endTime: "2026-12-12T09:30:00+02:00",
    },
  },
};

const [url, kind = "contact"] = process.argv.slice(2);
if (!url || !samples[kind]) {
  console.error("usage: node scripts/send-sample.mjs <webhook url> [contact|opportunity|appointment]");
  process.exit(1);
}

try {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(samples[kind]),
  });
  console.log(res.status, await res.text());
} catch (err) {
  console.error(`Could not reach ${url}: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
