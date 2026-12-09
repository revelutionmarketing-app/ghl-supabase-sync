import type { ReactNode } from "react";

export const metadata = {
  title: "GHL to Supabase sync",
  description: "Status of the HighLevel webhook sync",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          background: "#0f1419",
          color: "#e6e9ee",
        }}
      >
        {children}
      </body>
    </html>
  );
}
