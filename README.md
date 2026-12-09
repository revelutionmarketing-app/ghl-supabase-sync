# GHL to Supabase sync

Signed [HighLevel (GoHighLevel)](https://www.gohighlevel.com/) webhooks into your own Supabase Postgres database. Verified, deduplicated, safe to retry, and built for agencies that run many sub-accounts.

Zapier and plain GHL workflows are fine until you need your own data model, a client-facing portal, reporting across sub-accounts, or webhooks you can trust. This repo is the missing middle layer: a small Next.js (TypeScript) service that receives HighLevel events, proves they really came from HighLevel, and writes them to tables you control.

```
HighLevel  --signed POST-->  /api/webhooks/ghl  --verify--> dedupe --> upsert --> Supabase (RLS on)
                                                                                      |
                                              /  (status dashboard, Basic auth) <-----+
```

## What it does

- **Verifies every request.** Checks the `X-GHL-Signature` header (Ed25519, over the raw body) against HighLevel's public keys. Unsigned or altered requests get a 401 and write nothing.
- **Survives HighLevel's key rotation.** HighLevel rotates its signing key on **2026-12-21 at 07:30 UTC**. Both keys are built in and a signature is accepted from either. After that date, delete the old key in `src/lib/ghl/keys.ts`.
- **Safe to retry.** Each delivery is logged once by the SHA-256 of its raw body. A repeat of a finished delivery is answered 200 and skipped. A delivery that failed is processed again when it is re-sent.
- **Handles messy order.** An older update never overwrites newer data. A partial update (for example a tag change) changes only the fields it carries and never blanks the rest.
- **Soft deletes.** A delete event sets `deleted_at`. A late, out-of-order update cannot bring the row back.
- **Many sub-accounts, one database.** Every row is keyed by `(location_id, id)`, so the same IDs in different HighLevel locations never collide.
- **Private by default.** Row level security is on for every table with no policies, so the public API keys can read nothing. Only the server (service role) writes. The dashboard does not exist until you set a username and password, and it shows counts and an event log only, never contact details.

Events synced: `Contact*`, `Opportunity*` and `Appointment*` (create, update, delete and the variants in between). Any other event type is accepted, logged as `ignored` and answered 200, so HighLevel does not keep retrying it.

## Quick start

1. **Create the tables.** In the Supabase SQL editor, run [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) (or `supabase db push`).
2. **Configure.** Copy `.env.example` to `.env.local` and fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Optionally set `DASHBOARD_USER` and `DASHBOARD_PASSWORD`.
3. **Run.**
   ```bash
   npm install
   npm run dev        # http://localhost:3000
   ```
4. **Deploy** anywhere that runs Next.js (Vercel works out of the box). Set the same environment variables there.
5. **Point HighLevel at it.** In your HighLevel marketplace app, open the webhook settings and paste `https://your-domain.com/api/webhooks/ghl` against the events you want. See HighLevel's [webhook guide](https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide).

To try it locally without HighLevel, start the dev server with `GHL_ALLOW_UNSIGNED=true` (ignored in production builds) and run:

```bash
node scripts/send-sample.mjs http://localhost:3000/api/webhooks/ghl contact
```

## Data model

| Table | Holds |
| --- | --- |
| `ghl_contacts` | Contacts: name, email, phone, tags, custom fields, address, DND, dates |
| `ghl_opportunities` | Opportunities: contact, pipeline, stage, status, value |
| `ghl_appointments` | Appointments: contact, calendar, start and end time, status, users |
| `ghl_events` | One row per distinct webhook body, with status, attempts and any error |

Each entity table also keeps the full original payload in a `raw` JSON column, so nothing HighLevel sends is lost when you later need a field this repo does not map yet.

## Tests

```bash
npm test                                   # 51 unit tests (signatures, mapping, the webhook pipeline)
TEST_DATABASE_URL=postgres://... npm run test:sql   # 13 checks of the SQL against a real Postgres
```

The unit tests use HighLevel's documented example payloads and a throwaway key pair, so they need no HighLevel account. The SQL tests run in a transaction that is rolled back, and cover duplicate claims, retries, partial and stale updates, soft deletes, location isolation and the row level security rules. Point `TEST_DATABASE_URL` at a **throwaway** database: the script creates the `ghl_*` tables in it.

## Security notes

- The service role key bypasses row level security. Keep it on the server only, never in a browser or a public repo.
- Verify against the raw request body. This repo reads the body as text before anything parses it, because re-serialised JSON changes the bytes and breaks the signature.
- Failed writes return a 500 without any database error text in the response.

## Honest limits

- Verified against HighLevel's published schemas for `ContactCreate`, `OpportunityCreate` and `AppointmentCreate`. The update and delete variants are handled by the same field mapping and are covered by synthetic test payloads. Fields you need that are not mapped are still in `raw`.
- Not yet run against a live HighLevel account. HighLevel documents signatures for marketplace-app webhooks. Check whether workflow "Custom Webhook" actions send the same header before relying on them; if they do not, use a marketplace app, or put your own shared-secret check in front.
- No queue: events are written inside the request. That is fine for normal agency volumes. For bursts in the thousands per second, put a queue in front.
- Retention is up to you: `ghl_events` grows by one row per distinct delivery.

## Stack

Next.js 16, TypeScript, Supabase (Postgres + `@supabase/supabase-js`), zod, Vitest. Runtime dependencies are pinned to exact versions.

## Licence

MIT. See [LICENSE](LICENSE).

Built by [Revelution](https://revelution.co.za), Pretoria, South Africa.
