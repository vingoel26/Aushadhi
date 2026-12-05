// Owner: Rohan (P2 / customer end-to-end journey)
import { test, expect } from "@playwright/test";
test("customer can search demo data and review basket", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("DEMO DATA —")).toBeVisible();
  await page.getByRole("searchbox").fill("Amoxicillin");
  await expect(
    page.getByRole("button", { name: "Demo Amoxicillin 500" }),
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
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("button", { name: "Pain relief", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Demo Paracetamol 500", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Demo Amoxicillin 500", exact: true }),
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
  const medicineId = "10000000-0000-4000-8000-000000000003";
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
            raw_text: "Amoxicillin 500",
            parsed: { name: "Amoxicillin", strength: "500 mg" },
            match: {
              medicine_id: null,
              confidence: 0.8,
              candidates: [
                {
                  medicine_id: medicineId,
                  brand: "Demo Amoxicillin 500",
                  score: 0.8,
                },
              ],
            },
            needs_review: true,
            in_stock: false,
            offers: [],
            candidate_offers: [
              { medicine_id: medicineId, price: 42, distance_km: 1 },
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
  await page
    .getByLabel("Catalog match for medicine 1")
    .selectOption(medicineId);
  await expect(confirm).toBeDisabled();
  await page.getByLabel("I checked every medicine, strength and form.").check();
  await confirm.click();
  await expect(page.locator("#basket")).toContainText("Demo Amoxicillin 500");
  await expect(page.locator("#basket")).toContainText(
    "Rx: prescription review required",
  );
});

test("keyboard navigation and denied geolocation have accessible fallbacks", async ({
  page,
}) => {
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
    name: "Demo Paracetamol 500",
    exact: true,
  });
  await medicine.click();
  await expect(
    page
      .getByRole("heading", { name: "Demo Paracetamol 500", exact: true })
      .last(),
  ).toBeFocused();
  await page.getByRole("button", { name: "Close medicine details" }).click();
  await expect(medicine).toBeFocused();
});

test("Hindi preference persists and pharmacy list survives unavailable map tiles", async ({
  page,
}) => {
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
    .getByRole("button", { name: "Demo Hazratganj Pharmacy", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "चुनी हुई दवा दुकान की जानकारी" }),
  ).toBeVisible();
});

test("OCR unavailability is shown alongside manual entry", async ({ page }) => {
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
