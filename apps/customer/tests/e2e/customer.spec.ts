// Owner: Rohan (P2 / customer end-to-end journey)
import { test, expect, type Page } from "@playwright/test";

// Rows are verbatim dataset records (services/api/data_out/): medicines from
// medicine_normalized.csv + offers_dense.csv, stores from stores_osm.csv.
// The app has no demo mode; these tests stub the Supabase RPC HTTP layer the
// same way apps/shop/tests/e2e/shop.spec.ts does.
const PARA = "f5fea0b0-fff7-5ea5-874b-13fca6b2a780"; // aeldolo 650mg tablet
const PARA_SIBLING = "1a8b906f-391c-5a3e-bcab-b12be1a4fb51"; // lupipara 650mg tablet
const ZEDMOX = "12c46b37-a156-530e-98a8-141f35159104"; // zedmox 500mg capsule
const SHAKUN = "be2346fd-f069-5345-a53f-473fbf0b6583";
const APOLLO = "f3937bf6-e95e-585c-a464-08b138f5aa2e";
const medicines = [
  {
    medicine_id: PARA,
    brand: "aeldolo 650mg tablet",
    generic_name: "paracetamol",
    composition: [{ salt: "paracetamol", strength: "650 mg" }],
    salt_key: "paracetamol:650mg",
    strength: "650 mg",
    form: "tablet",
    pack_size: "strip of 10 tablets",
    manufacturer: "aelida healthcare",
    category: "analgesic/antipyretic/anti-inflammatory",
    mrp: 18,
    rx_required: false,
    is_jan_aushadhi: false,
    min_price: 11.67,
    stores_count: 15,
  },
  {
    medicine_id: PARA_SIBLING,
    brand: "lupipara 650mg tablet",
    generic_name: "paracetamol",
    composition: [{ salt: "paracetamol", strength: "650 mg" }],
    salt_key: "paracetamol:650mg",
    strength: "650 mg",
    form: "tablet",
    pack_size: "strip of 10 tablets",
    manufacturer: "lupin ltd",
    category: "analgesic/antipyretic/anti-inflammatory",
    mrp: 15.39,
    rx_required: false,
    is_jan_aushadhi: false,
    min_price: null,
    stores_count: 0,
  },
  {
    medicine_id: ZEDMOX,
    brand: "zedmox 500mg capsule",
    generic_name: "amoxycillin",
    composition: [{ salt: "amoxycillin", strength: "500 mg" }],
    salt_key: "amoxycillin:500mg",
    strength: "500 mg",
    form: "capsule",
    pack_size: "strip of 10 capsules",
    manufacturer: "zedwell private limited",
    category: "antibiotics",
    mrp: 59.65,
    rx_required: true,
    is_jan_aushadhi: false,
    min_price: 31.55,
    stores_count: 17,
  },
];
const stores = [
  {
    store_id: SHAKUN,
    store_name: "shakun medical store",
    address: "Lucknow",
    phone: "",
    lat: 26.8739181,
    lng: 80.9577993,
    distance_km: 3.2,
    badges: [],
    source: "osm",
    pharmacist_name: null,
    verified: false,
    is_open: null,
  },
  {
    store_id: APOLLO,
    store_name: "apollo pharmacy",
    address: "Lucknow",
    phone: "",
    lat: 26.8763066,
    lng: 80.9845078,
    distance_km: 5.0,
    badges: [],
    source: "osm",
    pharmacist_name: null,
    verified: false,
    is_open: null,
  },
];

async function stubRpcs(page: Page) {
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") {
      await route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "*",
        },
      });
      return;
    }
    const name = url.pathname.split("/").pop()!;
    const args = (request.postDataJSON() || {}) as Record<string, unknown>;
    let result: unknown = [];
    if (url.pathname.includes("/rpc/")) {
      if (name === "categories")
        result = [
          { category: "analgesic/antipyretic/anti-inflammatory", count: 2 },
          { category: "antibiotics", count: 1 },
        ];
      if (name === "search_medicines") {
        const q = String(args.q || "")
          .trim()
          .toLowerCase();
        result = !q
          ? medicines
          : medicines.filter((m) =>
              `${m.brand} ${m.generic_name} ${m.salt_key} ${m.category}`
                .toLowerCase()
                .includes(q),
            );
      }
      if (name === "nearby_stores") result = stores;
      if (name === "medicine_store_prices" && args.medicine_id === ZEDMOX)
        result = [
          {
            ...stores[0],
            medicine_id: ZEDMOX,
            price: 31.55,
            mrp: 59.65,
            availability: "in_stock",
            updated_at: new Date().toISOString(),
            deals: [],
          },
        ];
      if (name === "generic_alternatives" && args.medicine_id === PARA)
        result = [
          {
            medicine_id: PARA_SIBLING,
            brand: "lupipara 650mg tablet",
            min_price: null,
            is_jan_aushadhi: false,
            savings_pct: null,
          },
        ];
      if (name === "store_detail") result = { hours: {} };
    }
    await route.fulfill({
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "application/json",
      },
      body: JSON.stringify(result),
    });
  });
}

test("customer can search the dataset catalog and review basket", async ({
  page,
}) => {
  await stubRpcs(page);
  await page.goto("/");
  await page.getByRole("searchbox").fill("amoxycillin");
  await expect(
    page.getByRole("button", { name: "zedmox 500mg capsule" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add to basket" }).click();
  await expect(
    page.getByText("Rx: prescription review required"),
  ).toBeVisible();
  await expect(
    page.getByLabel("Prescription image", { exact: true }),
  ).toBeDisabled();
});

test("mobile filters, area persistence and language controls work together", async ({
  page,
}) => {
  await stubRpcs(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page
    .getByRole("button", {
      name: "analgesic/antipyretic/anti-inflammatory",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "aeldolo 650mg tablet", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "zedmox 500mg capsule", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Maximum pack price").fill("1");
  await expect(
    page.getByText("No matches. Try a different search or clear a filter."),
  ).toBeVisible();
  await page.getByLabel("Area / pincode").selectOption("26.86,80.98");
  await page.getByLabel("Search radius").selectOption("5");
  await page.reload();
  await expect(page.getByLabel("Area / pincode")).toHaveValue("26.86,80.98");
  await expect(page.getByLabel("Search radius")).toHaveValue("5");
  await page.getByRole("button", { name: "English / हिन्दी" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(
    page.getByRole("heading", { name: "अपने पास दवाएँ खोजें" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

test("scan-to-stock keeps ambiguous offers behind mandatory review", async ({
  page,
}) => {
  await stubRpcs(page);
  await page.route("**/v1/scan/prescription/stock?*", async (route) => {
    expect(new URL(route.request().url()).searchParams.get("radius_km")).toBe(
      "10",
    );
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        scan_id: "test-scan",
        rx_token: null,
        warnings: [],
        items: [
          {
            raw_text: "Amoxycillin 500",
            parsed: { name: "Amoxycillin", strength: "500 mg" },
            match: {
              medicine_id: null,
              confidence: 0.8,
              candidates: [
                {
                  medicine_id: ZEDMOX,
                  brand: "zedmox 500mg capsule",
                  score: 0.8,
                },
              ],
            },
            needs_review: true,
            in_stock: false,
            offers: [],
            candidate_offers: [
              { medicine_id: ZEDMOX, price: 42, distance_km: 1 },
            ],
          },
        ],
      },
    });
  });
  await page.goto("/");
  await page.getByLabel("I consent to image processing.").check();
  await page.getByLabel("Prescription image", { exact: true }).setInputFiles({
    name: "prescription.png",
    mimeType: "image/png",
    buffer: Buffer.from("mock image; the OCR API is stubbed for this test"),
  });
  await expect(
    page.getByText("Top candidate’s offers — verify the match"),
  ).toContainText("₹42");
  const confirm = page.getByRole("button", { name: "Confirm reviewed list" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Catalog match for medicine 1").selectOption(ZEDMOX);
  await expect(confirm).toBeDisabled();
  await page.getByLabel("I checked every medicine, strength and form.").check();
  await confirm.click();
  await expect(page.locator("#basket")).toContainText("zedmox 500mg capsule");
  await expect(page.locator("#basket")).toContainText(
    "Rx: prescription review required",
  );
});

test("keyboard navigation and denied geolocation have accessible fallbacks", async ({
  page,
}) => {
  await stubRpcs(page);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_success, failure) => {
      failure?.({
        code: 1,
        message: "Denied",
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      });
    };
  });
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to medicine results" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#compare")).toBeFocused();

  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Location unavailable" }),
  ).toBeVisible();
  await expect(page.getByLabel("Area / pincode")).toBeFocused();

  const medicine = page.getByRole("button", {
    name: "aeldolo 650mg tablet",
    exact: true,
  });
  await medicine.click();
  await expect(
    page
      .getByRole("heading", { name: "aeldolo 650mg tablet", exact: true })
      .last(),
  ).toBeFocused();
  await page.getByRole("button", { name: "Close medicine details" }).click();
  await expect(medicine).toBeFocused();
});

test("Hindi preference persists and pharmacy list survives unavailable map tiles", async ({
  page,
}) => {
  await stubRpcs(page);
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "English / हिन्दी" }).click();
  await page.reload();
  await expect(page.getByLabel("पर्चे की तस्वीर", { exact: true })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "नामों का मिलान करें" }),
  ).toBeVisible();

  const map = page.getByRole("region", { name: "दवा दुकानों का नक्शा" });
  await map.scrollIntoViewIfNeeded();
  await expect(map.getByRole("status")).toContainText(
    "नक्शे की पृष्ठभूमि उपलब्ध नहीं है",
  );
  await page
    .getByRole("button", { name: "shakun medical store", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "चुनी हुई दवा दुकान की जानकारी" }),
  ).toBeVisible();
});

test("OCR unavailability is shown alongside manual entry", async ({ page }) => {
  await stubRpcs(page);
  await page.route("**/v1/scan/prescription/stock?*", (route) =>
    route.fulfill({
      status: 503,
      headers: { "access-control-allow-origin": "*" },
      json: {
        detail: "OCR is unavailable. Enter the medicine names manually.",
      },
    }),
  );
  await page.goto("/");
  const scan = page.locator("#scan");
  await scan.getByLabel("I consent to image processing.").check();
  await scan.getByLabel("Prescription image", { exact: true }).setInputFiles({
    name: "prescription.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "mock image; this test simulates an unavailable OCR provider",
    ),
  });
  await expect(scan.getByRole("alert")).toContainText("OCR is unavailable");
  await expect(scan.getByLabel("Or enter one medicine per line")).toBeEnabled();
  await expect(
    scan.getByRole("button", { name: "Confirm reviewed list" }),
  ).toHaveCount(0);
});
