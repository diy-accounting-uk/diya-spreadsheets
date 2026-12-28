// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// The download, donate and product pages stay where they are while they load on a phone with a slow connection:
// Chrome's layout shift of each is under 0.1, the limit of a good page (https://web.dev/articles/cls).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { startStaticServer } from "./serve.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "../spreadsheets.diyaccounting.co.uk/public");

const SHIFT_LIMIT = 0.1;
const PHONE = { width: 390, height: 844 };
const SLOW = { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 };

let site;

test.beforeAll(async () => {
  site = await startStaticServer(PUBLIC_DIR);
});

test.afterAll(async () => {
  await site.close();
});

const CATALOGUE = ["BasicSoleTrader", "SelfEmployed", "Company", "TaxiDriver", "Payslip05"]
  .map(
    (id) => `
[[products]]
id = "${id}"
name = "${id}"
description = "Complete accounting spreadsheet for limited companies. Includes sales, purchases, VAT, corporation tax, payroll, dividends, and year-end accounts."

  [[products.periods]]
  date = "2027-03-31"
  label = "31 March 2027"
  short = "Mar27"
  format = "Excel 2007"
  filename = "GB Accounts ${id} 2027-03-31 (Mar27) Excel 2007.zip"
`,
  )
  .join("");

const blockOtherSites = (page) =>
  page.route(
    (url) => !url.href.startsWith(site.baseUrl),
    (route) => route.abort(),
  );

const catalogueHasArrived = (page) => expect(page.locator("#period-select")).toContainText("31 March 2027");

const SERVED = { status: 200, contentType: "text/plain", body: CATALOGUE };
const REFUSED = { status: 503 };
const DONATION = { donateFilename: "GB Accounts Company 2027-03-31 (Mar27) Excel 2007.zip", donateProduct: "Company" };
const NO_CATALOGUE = "Could not load product catalogue. Please try again later.";

async function openOnSlowPhone(page, address, stored = {}, answer = SERVED) {
  await blockOtherSites(page);
  await page.route("**/catalogue.toml", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill(answer);
  });
  await page.route("**/zips/**", (route) => route.fulfill({ status: 204 }));
  await page.addInitScript((items) => {
    localStorage.setItem("consent.analytics", "declined");
    for (const [key, value] of Object.entries(items)) sessionStorage.setItem(key, value);
    window.shifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.shifts.push({
          value: entry.value,
          afterInput: entry.hadRecentInput,
          moved: entry.sources.map(({ node }) =>
            (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.outerHTML.slice(0, 80),
          ),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  }, stored);
  const devTools = await page.context().newCDPSession(page);
  await devTools.send("Network.enable");
  await devTools.send("Network.setCacheDisabled", { cacheDisabled: true });
  await devTools.send("Network.emulateNetworkConditions", SLOW);
  await page.goto(`${site.baseUrl}/${address}`, { waitUntil: "load" });
}

async function expectStill(page, { afterInput = true, limit = SHIFT_LIMIT } = {}) {
  await page.waitForTimeout(1000);
  const shifts = (await page.evaluate(() => window.shifts)).filter((shift) => afterInput || !shift.afterInput);
  const total = shifts.reduce((sum, { value }) => sum + value, 0);
  expect(total, JSON.stringify(shifts, null, 1)).toBeLessThan(limit);
}

test.describe("on a phone with a slow connection", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  for (const query of ["", "?product=SelfEmployed", "?product=Company", "?product=TaxiDriver", "?product=Payslip05"]) {
    test(`download.html${query} stays still when the catalogue arrives`, async ({ page }) => {
      await openOnSlowPhone(page, `download.html${query}`);
      await catalogueHasArrived(page);
      await expect(page.locator(".license-notice")).toBeVisible();
      await expectStill(page);
    });
  }

  test("download.html stays still for a donor who comes back to a package", async ({ page }) => {
    await openOnSlowPhone(page, "download.html?stripe=success", DONATION);
    await expect(page.locator("#download-available-btn")).toBeVisible();
    await expect(page.locator("#period-select")).toBeVisible();
    await expectStill(page);
  });

  test("download.html stays still for a donor who chose no package", async ({ page }) => {
    await openOnSlowPhone(page, "download.html?stripe=success");
    await catalogueHasArrived(page);
    await expect(page.locator("#donation-thanks > h3")).toBeVisible();
    await expectStill(page);
  });

  test("donate.html stays still, with a package chosen and without, and after the download starts", async ({ page }) => {
    await openOnSlowPhone(page, "donate.html");
    await expectStill(page);
    await page.goto(`${site.baseUrl}/donate.html?product=Company&filename=company.zip`, { waitUntil: "load" });
    await expectStill(page);
    await page.locator("#skip-donate-link").click();
    await expect(page.locator("#after-download-filing iframe")).toHaveAttribute("src", /youtube-nocookie/);
    await expectStill(page, { afterInput: false });
  });

  test("products/taxi-driver.html stays still", async ({ page }) => {
    await openOnSlowPhone(page, "products/taxi-driver.html");
    await expectStill(page);
  });
});

test.describe("on a wide phone, when the catalogue is refused", () => {
  test.use({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true });

  const topOf = (page, selector) => page.locator(selector).evaluate((element) => element.getBoundingClientRect().top + window.scrollY);

  for (const { visit, address, stored, words } of [
    { visit: "a visitor", address: "download.html", stored: {}, words: NO_CATALOGUE },
    {
      visit: "a donor who comes back to a package",
      address: "download.html?stripe=success",
      stored: DONATION,
      words: "Could not load product catalogue. You can still download the package you chose.",
    },
  ]) {
    test(`download.html stays still for ${visit}`, async ({ page }) => {
      await openOnSlowPhone(page, address, stored, REFUSED);
      const before = await topOf(page, "#docs-download-form");
      await expect(page.locator("#product-description")).toHaveText(words);
      expect(await topOf(page, "#docs-download-form")).toBe(before);
      await expectStill(page, { limit: 0.01 });
    });
  }
});

test.describe("while the catalogue is on its way", () => {
  let sendCatalogue;

  test.beforeEach(async ({ page }) => {
    await blockOtherSites(page);
    const sent = new Promise((resolve) => {
      sendCatalogue = resolve;
    });
    await page.route("**/catalogue.toml", async (route) => {
      await sent;
      await route.fulfill({ status: 200, contentType: "text/plain", body: CATALOGUE });
    });
    await page.route("**/zips/**", (route) => route.fulfill({ status: 204 }));
  });

  test("download.html shows its two lists, and no download button", async ({ page }) => {
    await page.goto(`${site.baseUrl}/download.html`);
    await expect(page.locator("#product-select")).toBeVisible();
    await expect(page.locator("#product-select")).toContainText("Loading catalogue...");
    await expect(page.locator("#period-select")).toBeVisible();
    await expect(page.locator("#download-donate-btn")).toBeHidden();
    sendCatalogue();
    await expect(page.locator("#download-donate-btn")).toBeVisible();
  });

  test("download.html tells a donor who comes back to a package that the download is coming", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("donateFilename", "company.zip"));
    await page.goto(`${site.baseUrl}/download.html?stripe=success`);
    const wait = page.getByText("Your download starts in a moment.");
    await expect(wait).toBeVisible();
    sendCatalogue();
    await expect(page.locator("#download-available-btn")).toBeVisible();
    await expect(wait).toBeHidden();
  });
});

test("download.html shows no form, and the rest of the page, when the catalogue does not come", async ({ page }) => {
  await page.route("**/catalogue.toml", (route) => route.fulfill(REFUSED));
  await page.goto(`${site.baseUrl}/download.html?stripe=success`);
  await expect(page.locator("#product-description")).toHaveText(NO_CATALOGUE);
  await expect(page.locator("#product-description")).toBeVisible();
  await expect(page.locator("#download-form")).toBeHidden();
  await expect(page.locator("#chosen-package")).toBeHidden();
  await expect(page.locator(".license-notice")).toBeVisible();
  await expect(page.locator("#donation-thanks > h3")).toBeVisible();
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("download.html leaves no empty room for the form and shows the licence notice", async ({ page }) => {
    await page.goto(`${site.baseUrl}/download.html`);
    await expect(page.locator("#download-form")).toHaveCSS("display", "none");
    await expect(page.locator("#product-description")).toHaveCSS("min-height", "0px");
    await expect(page.locator(".license-notice")).toBeVisible();
  });
});

for (const width of [1440, 390, 320]) {
  test(`the three pages have no accessibility fault at ${width} pixels`, async ({ page }) => {
    await blockOtherSites(page);
    await page.setViewportSize({ width, height: 900 });
    for (const address of ["download.html?product=Company", "donate.html", "products/taxi-driver.html"]) {
      await page.goto(`${site.baseUrl}/${address}`);
      if (address.startsWith("download")) await expect(page.locator("#download-donate-btn")).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const faults = violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`);
      expect(faults, address).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), address).toBeLessThanOrEqual(width);
    }
  });
}
