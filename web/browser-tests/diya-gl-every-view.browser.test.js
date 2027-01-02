// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/diya-gl-every-view.browser.test.js
//
// Every view of the four products, with a book open, on a desktop and two
// phones: axe finds nothing on the page, and the page does not scroll
// sideways. On a desktop no table does either. The business has a long name,
// because the header holds it at each width.

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import path from "node:path";
import { writeBookJson } from "../../app/lib/diya-gl-interchange.js";
import { loadDiyaGlData } from "../../app/lib/diya-gl-loader.js";
import { openable, withCostTypedOver } from "../../app/test/helpers/typed-over-accounts.js";
import { openView } from "./diya-gl-views.js";
import { startStaticServer } from "./serve.js";

const BOOKS = {
  bst: "precision-code-ltd/bst",
  se: "precision-code-ltd/advanced",
  taxi: "basic-taxi-driver/taxi",
  ltd: "precision-code-ltd/full",
};
const NAME = "Wharfside Joinery and Shopfitting Contractors of Example Town";
const DESKTOP = 1440;

let site;
test.beforeAll(async () => {
  site = await startStaticServer(
    path.join(process.cwd(), "web/diya-gl.co.uk/public"),
    path.join(process.cwd(), "infra/main/resources/diya-gl-security-headers.json"),
  );
});
test.afterAll(() => site.close());

async function openBook(page, product) {
  const { book, lines } = loadDiyaGlData(path.join(process.cwd(), "examples", BOOKS[product]));
  const named = { ...book, entityInformation: { ...book.entityInformation, organizationIdentifier: NAME } };
  await page.addInitScript(() => localStorage.setItem("consent.analytics", "declined"));
  await page.goto(`${site.baseUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
  await page
    .locator("#file-picker")
    .setInputFiles({ name: "book.json", mimeType: "application/json", buffer: Buffer.from(writeBookJson(named, lines)) });
  await expect(page.locator(".title-business")).toHaveText(NAME, { timeout: 30_000 });
}

// What has more across than it shows: the page, and on a desktop each box in view.
const sidewaysScrolls = (page, boxesToo) =>
  page.evaluate((boxesToo) => {
    const root = document.documentElement;
    const boxes = [...document.querySelectorAll("#view-root *")].filter(
      (box) => /auto|scroll/.test(getComputedStyle(box).overflowX) && box.checkVisibility({ contentVisibilityAuto: true }),
    );
    return [root, ...(boxesToo ? boxes : [])]
      .filter((box) => box.scrollWidth > box.clientWidth + (box === root ? 0 : 1))
      .map((box) => `${box.className || box.tagName}: ${box.scrollWidth} in ${box.clientWidth}`);
  }, boxesToo);

async function expectItFits(page, name, width) {
  expect.soft(await sidewaysScrolls(page, width === DESKTOP), name).toEqual([]);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect
    .soft(
      violations.map(({ id, nodes }) => `${id}: ${nodes[0].html.slice(0, 200)}`),
      name,
    )
    .toEqual([]);
}

for (const product of Object.keys(BOOKS)) {
  for (const width of [DESKTOP, 390, 320]) {
    test(`${product}: each view passes axe and fits across, ${width} wide`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await openBook(page, product);
      const views = await page.locator(".tab-btn[data-view]").evaluateAll((tabs) => tabs.map((tab) => tab.dataset.view));
      expect(views.length).toBeGreaterThan(8);
      for (const view of views) {
        await openView(page, view);
        await expectItFits(page, view, width);
      }
    });
  }

  test(`${product}: the checks of a workbook whose figures differ pass axe and fit across at each width`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("consent.analytics", "declined"));
    await page.goto(`${site.baseUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
    const { name, bytes } = await openable(await withCostTypedOver(product));
    await page.locator("#file-picker").setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
    await openView(page, "checks");
    const differ = page.getByRole("table", { name: "Figures that differ from the workbook" });
    await expect(differ).toBeVisible();
    await page.locator("#view-root details").evaluateAll((all) => {
      for (const part of all) part.open = true;
    });
    for (const width of [DESKTOP, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expectItFits(page, `${width} wide`, width);
      await expect(differ.getByRole("columnheader")).toHaveText(["Sheet and cell", "Workbook", "This page"]);
      await expect(differ.getByRole("row").nth(1).getByRole("cell")).toHaveCount(3);
    }
  });
}
