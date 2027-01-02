// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/spreadsheets-donation-return.browser.test.js
// The page a donor returns to from Stripe or PayPal: a thank-you and share
// links on every return, and a download only when a package was chosen
// before the donation.

import { test, expect } from "@playwright/test";
import path from "node:path";
import { startStaticServer } from "./serve.js";

const PUBLIC_DIR = path.join(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public");
const SHARE_HOME = "https://spreadsheets.diyaccounting.co.uk/";

const catalogue = `generated = "2026-11-22"

[[products]]
id = "BasicSoleTrader"
name = "Basic Sole Trader"
description = "Basic Sole Trader accounts"

  [[products.periods]]
  date = "2026-04-05"
  label = "5 April 2026"
  short = "Any"
  format = "Excel 2007"
  filename = "basic-sole-trader.zip"
`;

let closeServer;
let baseUrl;

test.beforeAll(async () => {
  const server = await startStaticServer(PUBLIC_DIR);
  baseUrl = server.baseUrl;
  closeServer = server.close;
});

test.afterAll(async () => {
  await closeServer();
});

const RETURNS = [
  { provider: "Stripe", query: "stripe=success" },
  { provider: "PayPal", query: "st=Completed" },
];

// Serves the catalogue and the zips, and records every request for a zip.
async function stubSite(page) {
  const zipRequests = [];
  await page.route("**/catalogue.toml", (route) => route.fulfill({ status: 200, contentType: "text/plain", body: catalogue }));
  await page.route("**/zips/**", (route) => {
    zipRequests.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      headers: { "content-disposition": "attachment; filename=basic-sole-trader.zip" },
      body: "",
    });
  });
  return zipRequests;
}

async function saveChosenPackage(page) {
  await page.goto(`${baseUrl}/download.html`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    window.localStorage.setItem("consent.analytics", "denied");
    window.sessionStorage.setItem("donateProduct", "BasicSoleTrader");
    window.sessionStorage.setItem("donateFilename", "basic-sole-trader.zip");
    window.sessionStorage.setItem("donateAmount", "10");
  });
}

async function expectThanksAndShareLinks(page) {
  await expect(page.locator("#donation-thanks")).toBeVisible();
  await expect(page.locator("#donation-thanks-text")).toHaveText(/^Thank you for your donation/);
  await expect(page.locator("#donation-thanks > h2")).toHaveText("Tell someone who keeps their own records");
  const expected = {
    x: `https://twitter.com/intent/tweet?url=${encodeURIComponent(`${SHARE_HOME}?utm_source=share&utm_medium=x`)}&text=`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(`${SHARE_HOME}?utm_source=share&utm_medium=facebook`)}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(`${SHARE_HOME}?utm_source=share&utm_medium=linkedin`)}`,
    whatsapp: "https://wa.me/?text=",
    email: "mailto:?subject=",
  };
  for (const [network, start] of Object.entries(expected)) {
    const href = await page.locator(`#share-links a[data-network="${network}"]`).getAttribute("href");
    expect(href.startsWith(start), `${network}: ${href}`).toBe(true);
    expect(decodeURIComponent(href)).toContain(`utm_source=share&utm_medium=${network}`);
  }
  await expect(page.locator('#share-links [data-network="copy"]')).toBeVisible();
}

for (const { provider, query } of RETURNS) {
  test.describe(`download.html — returning from ${provider}`, () => {
    test("with a package chosen: thanks, share links, and the package downloads", async ({ page }) => {
      const zipRequests = await stubSite(page);
      await saveChosenPackage(page);
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.goto(`${baseUrl}/download.html?${query}`, { waitUntil: "commit" }),
      ]);
      expect(download.suggestedFilename()).toBe("basic-sole-trader.zip");
      await download.cancel();
      await expectThanksAndShareLinks(page);
      await expect(page.locator("#download-available")).toBeVisible();
      expect(zipRequests).toHaveLength(1);
    });

    test("with no package chosen: thanks and share links, and nothing downloads", async ({ page }) => {
      const zipRequests = await stubSite(page);
      let downloads = 0;
      page.on("download", () => (downloads += 1));
      await Promise.all([
        page.waitForResponse("**/catalogue.toml"),
        page.goto(`${baseUrl}/download.html?${query}`, { waitUntil: "domcontentloaded" }),
      ]);
      await expect(page.locator("#download-form")).toBeVisible();
      await expectThanksAndShareLinks(page);
      await expect(page.locator("#download-available")).toBeHidden();
      expect(zipRequests).toHaveLength(0);
      expect(downloads).toBe(0);
    });
  });
}

test.describe("download.html — returning when the catalogue is refused", () => {
  const refuseCatalogue = (page) => page.route("**/catalogue.toml", (route) => route.fulfill({ status: 503 }));

  for (const { provider, query } of RETURNS) {
    test(`from ${provider} with a package chosen: a link that downloads it, and a reload that starts it`, async ({ page }) => {
      const zipRequests = await stubSite(page);
      await saveChosenPackage(page);
      await refuseCatalogue(page);
      await page.goto(`${baseUrl}/download.html?${query}`);
      await expectThanksAndShareLinks(page);
      await expect(page.locator("#chosen-package-name")).toHaveText("basic-sole-trader.zip");
      await expect(page.locator("#product-select")).toBeHidden();
      await expect(page.locator("#download-donate-btn")).toBeHidden();
      expect(zipRequests).toHaveLength(0);

      const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#chosen-package-link").click()]);
      expect(download.url()).toBe(`${baseUrl}/zips/basic-sole-trader.zip`);
      await download.cancel();

      await page.unroute("**/catalogue.toml");
      await stubSite(page);
      const [restarted] = await Promise.all([page.waitForEvent("download"), page.reload({ waitUntil: "commit" })]);
      expect(restarted.suggestedFilename()).toBe("basic-sole-trader.zip");
      await restarted.cancel();
    });
  }

  test("with no donation, or with a donation for a generated package: no link to a file chosen before", async ({ page }) => {
    await stubSite(page);
    await saveChosenPackage(page);
    await refuseCatalogue(page);
    const words = page.locator("#product-description");
    await page.goto(`${baseUrl}/download.html`);
    await expect(words).toHaveText(/Please try again later/);
    await expect(page.locator("#chosen-package")).toBeHidden();

    await page.evaluate(() =>
      window.sessionStorage.setItem(
        "generatePending",
        JSON.stringify({ number: "01234567", name: "EXAMPLE LIMITED", yearEnd: "2027-03-31", donation: "10" }),
      ),
    );
    await page.goto(`${baseUrl}/download.html?stripe=success`);
    await expect(words).toHaveText(/Please try again later/);
    await expect(page.locator("#chosen-package")).toBeHidden();
  });
});

test.describe("download.html — the share links", () => {
  test("a page reached without a donation shows no thank-you", async ({ page }) => {
    await stubSite(page);
    await Promise.all([
      page.waitForResponse("**/catalogue.toml"),
      page.goto(`${baseUrl}/download.html`, { waitUntil: "domcontentloaded" }),
    ]);
    await expect(page.locator("#download-form")).toBeVisible();
    await expect(page.locator("#donation-thanks")).toBeHidden();
  });

  test("Copy link copies the home page tagged for the copy", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await stubSite(page);
    await page.goto(`${baseUrl}/download.html?stripe=success`, { waitUntil: "domcontentloaded" });
    await page.click('#share-links [data-network="copy"]');
    await expect(page.locator("#share-status")).toHaveText("Link copied.");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(`${SHARE_HOME}?utm_source=share&utm_medium=copy`);
  });

  test("a browser that can share natively offers one Share button in place of the links", async ({ page }) => {
    const shared = [];
    await page.exposeFunction("recordShare", (data) => shared.push(data));
    await page.addInitScript(() => {
      navigator.share = (data) => {
        window.recordShare(data);
        return Promise.resolve();
      };
    });
    await stubSite(page);
    await page.goto(`${baseUrl}/download.html?st=Completed`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#share-native")).toBeVisible();
    await expect(page.locator("#share-links")).toBeHidden();
    await page.click("#share-native");
    await expect.poll(() => shared.length).toBe(1);
    expect(shared[0].url).toBe(`${SHARE_HOME}?utm_source=share&utm_medium=native`);
  });
});
