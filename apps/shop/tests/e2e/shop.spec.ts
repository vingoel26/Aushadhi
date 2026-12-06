// Owner: Vinayak (P4 / browser regressions with explicit network fixtures)
import { test, expect, type Page } from "@playwright/test";
const sid = "20000000-0000-4000-8000-000000000001";
const rx = "10000000-0000-4000-8000-000000000003";
const otc = "10000000-0000-4000-8000-000000000001";
const medicines = [
  {
    medicine_id: rx,
    brand: "Rx medicine",
    rx_required: true,
    barcode: "RX123",
    strength: "500mg",
    pack_size: "10 tablets",
    mrp: 100,
  },
  {
    medicine_id: otc,
    brand: "OTC medicine",
    rx_required: false,
    barcode: "OTC123",
    strength: "500mg",
    pack_size: "10 tablets",
    mrp: 100,
  },
];
const store = {
  id: sid,
  name: "Test pharmacy",
  address: "Lucknow",
  pincode: "226001",
  phone: "9999999999",
  pharmacist_name: "Test pharmacist",
  hours: {},
};
async function setup(page: Page) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  await page.addInitScript(() => {
    const payload = {
      sub: "30000000-0000-4000-8000-000000000001",
      role: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    const token =
      btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })) +
      "." +
      btoa(JSON.stringify(payload)) +
      ".test";
    localStorage.setItem(
      "sb-127-auth-token",
      JSON.stringify({
        access_token: token,
        refresh_token: "test",
        token_type: "bearer",
        expires_at: payload.exp,
        expires_in: 3600,
        user: {
          id: payload.sub,
          email: "test@example.com",
          app_metadata: {},
          user_metadata: {},
        },
      }),
    );
  });
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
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
    const args = request.postDataJSON() || {};
    let result: unknown = [];
    if (url.pathname.includes("/rpc/")) {
      calls.push({ name, args });
      if (name === "shop_inventory")
        result = medicines.map((m, i) => ({
          id: `batch-${i}`,
          medicine_id: m.medicine_id,
          batch_no: `B${i}`,
          expiry_date: "2099-01-01",
          qty: 20,
          selling_price: 10,
          effective_price: 10,
          purchase_price: 5,
          mrp: 100,
          brand: m.brand,
          pack_size: m.pack_size,
          rx_required: m.rx_required,
        }));
      if (name === "store_detail") result = { lat: 26.85, lng: 80.95 };
      if (name === "shop_catalog")
        result = args.q
          ? medicines.filter(
              (m) => m.barcode === args.q || m.brand.includes(args.q),
            )
          : medicines;
      if (name === "create_shop_invoice")
        result = {
          id: "invoice-1",
          invoice_no: 42,
          subtotal: 20,
          total: 20,
          discount: 0,
          payment_mode: "cash",
          created_at: new Date().toISOString(),
          items: [],
          receipt: {
            store: { ...store, licence_no: "TEST-LICENCE", gstin: null },
            items: medicines.map((m) => ({
              brand: m.brand,
              pack_size: m.pack_size,
              batch_no: "B",
              expiry_date: "2099-01-01",
              qty: 1,
              rate: 10,
              line_total: 10,
            })),
          },
        };
      if (name === "save_shop_profile") result = sid;
    } else if (name === "stores") result = [store];
    else if (name === "store_private")
      result = [{ licence_no: "TEST-LICENCE", gstin: "" }];
    await route.fulfill({
      json: result,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/shop");
  await expect(
    page.getByRole("heading", { name: "Inventory / स्टॉक" }),
  ).toBeVisible();
  return calls;
}
test("Rx identity survives another barcode; committed invoice prints independently of search", async ({
  page,
}) => {
  const calls = await setup(page);
  await page
    .getByRole("button", { name: "Quick sell / बिक्री", exact: true })
    .click();
  const scanner = page.getByRole("textbox", {
    name: "Barcode / medicine / बारकोड या दवा",
  });
  await scanner.fill("RX123");
  await scanner.press("Enter");
  await expect(
    page.getByLabel("Verifying pharmacist / जाँचकर्ता फार्मासिस्ट"),
  ).toBeVisible();
  await scanner.fill("OTC123");
  await scanner.press("Enter");
  await expect(
    page.getByLabel("Verifying pharmacist / जाँचकर्ता फार्मासिस्ट"),
  ).toBeVisible();
  await page
    .getByLabel("Verifying pharmacist / जाँचकर्ता फार्मासिस्ट")
    .fill("Pharmacist");
  await page
    .getByLabel("Prescription record reference / पर्चे का संदर्भ")
    .fill("RX-REF");
  await page
    .getByRole("button", { name: "Complete sale / बिक्री पूरी करें", exact: true })
    .click();
  await expect(page.locator("#invoice")).toContainText("Invoice / बिल #42");
  await expect(page.locator("#invoice")).toContainText("Rx medicine");
  const sale = calls.find((c) => c.name === "create_shop_invoice")!;
  expect(sale.args.rx_details).toEqual({
    verified_by: "Pharmacist",
    reference: "RX-REF",
  });
  expect(sale.args.items).toHaveLength(2);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#invoice")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Quick sell / बिक्री" }),
  ).not.toBeVisible();
});
test("CSV dry-run blocks unknown medicines and performs no write", async ({
  page,
}) => {
  const calls = await setup(page);
  await page
    .getByRole("button", { name: "CSV import / आयात", exact: true })
    .click();
  await page.getByLabel("Stock CSV").setInputFiles({
    name: "stock.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "medicine_id,batch_no,expiry,qty,purchase_price,selling_price,mrp\n10000000-0000-4000-8000-000000000099,B,2099-01-01,1,1,2,3",
    ),
  });
  await expect(page.getByText(/Unknown medicine/)).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Confirm purchase import / खरीद आयात की पुष्टि",
    }),
  ).toBeDisabled();
  expect(calls.some((c) => c.name === "add_stock_bulk")).toBe(false);
});
test("profile saves weekly hours rather than an empty object", async ({
  page,
}) => {
  const calls = await setup(page);
  await page
    .getByRole("button", { name: "Profile / दुकान", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save shop / सहेजें", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Inventory / स्टॉक" }),
  ).toBeVisible();
  expect(
    calls.find((c) => c.name === "save_shop_profile")?.args.hours,
  ).toMatchObject({ weekly: expect.any(Array) });
});

test("uncertain checkout retries the identical request after viewing history", async ({
  page,
}) => {
  await setup(page);
  const attempts: Record<string, unknown>[] = [];
  await page.route("**/rpc/create_shop_invoice", async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      await route.fulfill({
        status: 503,
        json: { message: "Temporary transport failure" },
        headers: { "access-control-allow-origin": "*" },
      });
    } else await route.fallback();
  });
  await page
    .getByRole("button", { name: "Quick sell / बिक्री", exact: true })
    .click();
  const scanner = page.getByRole("textbox", {
    name: "Barcode / medicine / बारकोड या दवा",
  });
  await scanner.fill("OTC123");
  await scanner.press("Enter");
  await expect(
    page.getByRole("button", {
      name: "Complete sale / बिक्री पूरी करें",
      exact: true,
    }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Complete sale / बिक्री पूरी करें", exact: true })
    .click();
  await expect(page.locator("p[role=alert]")).toContainText(
    "Temporary transport failure",
  );
  await page
    .getByRole("button", { name: "Invoices / बिल", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Quick sell / बिक्री", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Retry same sale / फिर प्रयास करें",
      exact: true,
    })
    .click();
  await expect(page.locator("#invoice")).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});
