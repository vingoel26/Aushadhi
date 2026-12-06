// Owner: Vinayak (P4 / real local-Supabase shop journey; no network mocks)
import { test, expect } from "@playwright/test";
test("onboard, purchase, bill and reprint against real Supabase", async ({
  page,
}) => {
  await page.goto("/shop");
  await page
    .getByLabel("Email / ईमेल", { exact: true })
    .fill(`shop-${Date.now()}@example.com`);
  await page
    .getByLabel("Password / पासवर्ड", { exact: true })
    .fill("Local-shop-test-123!");
  page.on("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Create account / खाता बनाएँ" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Add shop / दुकान जोड़ें" }),
  ).toBeVisible();
  await page.getByLabel("Store name / दुकान का नाम").fill("Browser pilot store");
  await page
    .getByLabel("Address / पता", { exact: true })
    .fill("Lucknow test address");
  await page.getByLabel("Pincode / पिनकोड").fill("226001");
  await page.getByLabel("Phone / फ़ोन", { exact: true }).fill("9999999999");
  await page
    .getByLabel("Pharmacist / फार्मासिस्ट", { exact: true })
    .fill("Test pharmacist");
  await page
    .getByLabel("Licence (private) / लाइसेंस (निजी)")
    .fill("TEST-LICENCE");
  await page
    .getByRole("button", { name: "Save shop / सहेजें", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Inventory / स्टॉक" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Search catalog / सूची खोजें" }).click();
  // Seed OTC medicine, selected by its name rather than relying on ordering.
  await page
    .getByRole("button", { name: /Paracetamol|Dolo|Crocin/i })
    .first()
    .click();
  const chosen = await page.locator("form h4").innerText();
  await page.locator('input[name="batch_no"]').fill("LIVE-BATCH");
  await page.locator('input[name="expiry"]').fill("2099-01-01");
  await page.locator('input[name="qty"]').first().fill("5");
  await page.locator('input[name="purchase_price"]').fill("5");
  await page.locator('input[name="selling_price"]').fill("10");
  await page.locator('input[name="mrp"]').fill("20");
  await page
    .getByRole("button", { name: "Record purchase / खरीद सहेजें" })
    .click();
  await expect(
    page.getByRole("cell", { name: "LIVE-BATCH", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Quick sell / बिक्री", exact: true })
    .click();
  const brand = chosen.split(" · ")[0];
  await page
    .getByRole("textbox", { name: "Barcode / medicine / बारकोड या दवा" })
    .fill(brand);
  await page.getByRole("button", { name: "Find / खोजें", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Complete sale / बिक्री पूरी करें",
      exact: true,
    }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Complete sale / बिक्री पूरी करें", exact: true })
    .click();
  await expect(page.locator("#invoice")).toContainText("TEST-LICENCE");
  await expect(page.locator("#invoice")).toContainText("₹10.00");
  await page
    .getByRole("button", { name: "Invoices / बिल", exact: true })
    .click();
  await page.getByRole("button", { name: "Load invoices / बिल देखें" }).click();
  await page
    .getByRole("button", { name: "View / reprint / बिल देखें" })
    .first()
    .click();
  await expect(page.locator("#invoice")).toContainText(brand);
});
