// Owner: Rohan (P2 / customer App Router shell)
import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Sasta Dawa — Medicine finder",
  description: "Same medicine. Lower price. Near you. Lucknow.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg" },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
