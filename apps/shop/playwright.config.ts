// Owner: Vinayak (P4 / shop browser acceptance)
import { defineConfig } from "@playwright/test";
const live = process.env.SHOP_LIVE_TEST === "1";
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: live ? "**/live.spec.ts" : "**/shop.spec.ts",
  fullyParallel: false,
  use: { baseURL: "http://localhost:3001", trace: "retain-on-failure" },
  webServer: {
    command: "npm run dev -w @sasta/shop",
    cwd: "../..",
    url: "http://localhost:3001",
    reuseExistingServer: false,
    env: {
      NEXT_PUBLIC_SUPABASE_URL:
        process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321",
      NEXT_PUBLIC_SUPABASE_ANON_KEY:
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "shop-browser-test",
      NEXT_PUBLIC_ENABLE_RESERVATIONS: "true",
      NEXT_PUBLIC_ENABLE_REPORTS: "true",
    },
  },
});
