import { createServiceClient } from "@/lib/supabaseStore";
import { getOverview, type Overview } from "@/lib/overview";

export const dynamic = "force-dynamic";

const card = {
  background: "#18202a",
  border: "1px solid #26313f",
  borderRadius: 12,
  padding: "16px 20px",
} as const;

const th = { textAlign: "left", padding: "8px 10px", color: "#8b98a8", fontWeight: 500 } as const;
const td = { padding: "8px 10px", borderTop: "1px solid #26313f" } as const;

export default async function Dashboard() {
  let data: Overview | null = null;
  let problem: string | null = null;
  try {
    data = await getOverview(createServiceClient());
  } catch (err) {
    problem = err instanceof Error ? err.message : "Could not load the overview";
  }

  return (
    <main style={{ maxWidth: 980, margin: "0 auto", padding: "32px 20px" }}>
      <h1 style={{ fontSize: 24, margin: "0 0 4px" }}>GHL to Supabase sync</h1>
      <p style={{ margin: "0 0 24px", color: "#8b98a8" }}>
        Counts and event log only. No contact details are shown here.
      </p>

      {problem && (
        <div style={{ ...card, borderColor: "#7a2e2e" }}>
          <strong>Could not read the database.</strong>
          <div style={{ color: "#c9a0a0", marginTop: 6 }}>{problem}</div>
        </div>
      )}

      {data && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
            {(
              [
                ["Contacts", data.totals.contacts],
                ["Opportunities", data.totals.opportunities],
                ["Appointments", data.totals.appointments],
              ] as const
            ).map(([label, n]) => (
              <div key={label} style={card}>
                <div style={{ color: "#8b98a8", fontSize: 13 }}>{label}</div>
                <div style={{ fontSize: 32, fontWeight: 600 }}>{n.toLocaleString("en")}</div>
              </div>
            ))}
          </div>

          <h2 style={{ fontSize: 16, margin: "28px 0 8px" }}>Contacts by location</h2>
          <div style={card}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr>
                  <th style={th}>Location ID</th>
                  <th style={th}>Contacts</th>
                </tr>
              </thead>
              <tbody>
                {data.byLocation.length === 0 && (
                  <tr>
                    <td style={td} colSpan={2}>
                      No contacts yet.
                    </td>
                  </tr>
                )}
                {data.byLocation.map((l) => (
                  <tr key={l.location_id}>
                    <td style={td}>{l.location_id}</td>
                    <td style={td}>{l.contacts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 style={{ fontSize: 16, margin: "28px 0 8px" }}>Latest 25 events</h2>
          <div style={card}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr>
                  <th style={th}>Received</th>
                  <th style={th}>Event</th>
                  <th style={th}>Location</th>
                  <th style={th}>Status</th>
                  <th style={th}>Tries</th>
                </tr>
              </thead>
              <tbody>
                {data.recentEvents.length === 0 && (
                  <tr>
                    <td style={td} colSpan={5}>
                      No events yet.
                    </td>
                  </tr>
                )}
                {data.recentEvents.map((e, i) => (
                  <tr key={i}>
                    <td style={td}>{new Date(e.received_at).toISOString().replace("T", " ").slice(0, 19)}</td>
                    <td style={td}>{e.event_type}</td>
                    <td style={td}>{e.location_id ?? "-"}</td>
                    <td style={{ ...td, color: e.status === "failed" ? "#e88" : undefined }}>{e.status}</td>
                    <td style={td}>{e.attempts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}
