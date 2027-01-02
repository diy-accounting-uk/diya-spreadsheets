// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// diya-gl-asset-rows.browser.test.js — the rows of each asset table of the Self
// Employed and the Company add up to the table's total, and the totals of the two
// tables to those of the Schedule sheet, for a book with an asset brought
// forward, one bought, one sold and, for a Company, one on a lease that starts
// in the year. A bought asset has its own name, and its supplier beside it.

import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import path from "node:path";
import { startStaticServer } from "./serve.js";
import { openView } from "./diya-gl-views.js";
import { loadDiyaGlData } from "../../app/lib/diya-gl-loader.js";
import { writeBookJson } from "../../app/lib/diya-gl-interchange.js";
import { REGISTERS } from "../../app/test/helpers/ltd-every-register.js";

const example = (name) => loadDiyaGlData(path.join(process.cwd(), "examples/precision-code-ltd", name));
let site;

test.beforeAll(async () => {
  site = await startStaticServer(
    path.join(process.cwd(), "web/diya-gl.co.uk/public"),
    path.join(process.cwd(), "infra/main/resources/diya-gl-security-headers.json"),
  );
});
test.afterAll(() => site.close());
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("consent.analytics", "declined")));

async function openAssets(page, product, { book, lines }) {
  await page.goto(`${site.baseUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".empty-state")).toBeVisible();
  await page
    .locator("#file-picker")
    .setInputFiles({ name: "book.json", mimeType: "application/json", buffer: Buffer.from(writeBookJson(book, lines)) });
  await openView(page, "fixed-assets");
}

const card = (page, title) =>
  page.locator("#view-root .panel-card").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const rowOf = (table, name) => table.locator("tbody tr").filter({ hasText: name });
const inPence = (text) => Math.round(Number(text.replace(/[£,]/g, "")) * 100);
const MONEY = /^-?£[\d,]+\.\d\d$/;

// The cost, the depreciation and the written down value of a row, in pence.
async function figuresOf(row) {
  const figures = (await row.locator("td.num").allInnerTexts()).filter((text) => MONEY.test(text));
  expect(figures).toHaveLength(3);
  return figures.map(inPence);
}

async function addsUpTo(table) {
  const rows = await Promise.all((await table.locator("tbody tr").all()).map(figuresOf));
  const total = await figuresOf(table.locator("tfoot tr"));
  expect([0, 1, 2].map((column) => rows.reduce((sum, row) => sum + row[column], 0))).toEqual(total);
  return total;
}

const scheduleTotals = (page) =>
  page.evaluate(() =>
    ["E1", "J1", "K1"].map((cell) => Math.round(window.DIYA_GL_SNAPSHOT.results["Fixedassets.xlsx!Schedule"][cell] * 100)),
  );

const VAN = { entryNumber: "TXN-0417", assetID: "FA-TRANSIT" };

// The van that the book buys in October, sold in December and named on both entries.
const withVanSold = ({ book, lines }) => ({
  book: {
    ...book,
    fixedAssets: [
      ...book.fixedAssets,
      {
        assetID: VAN.assetID,
        class: "motorVehicles",
        van: true,
        description: "Ford Transit Custom van",
        cost: 30000,
        acquiredDate: "2025-10-25",
      },
    ],
  },
  lines: [
    ...lines
      .filter((line) => line.accountMainID !== "fixed-asset-sales")
      .map((line) => (line.entryNumber === VAN.entryNumber ? { ...line, "diya-gl:assetID": VAN.assetID } : line)),
    {
      "entryNumber": "SALE-OF-BOUGHT",
      "sourceJournalID": "sales",
      "postingDate": "2025-12-01",
      "accountMainID": "fixed-asset-sales",
      "amount": 24000,
      "documentType": "invoice",
      "detailComment": "Private buyer",
      "taxCode": "S",
      "taxRate": 0.2,
      "diya-gl:assetID": VAN.assetID,
    },
  ],
});

const PRODUCTS = {
  se: { book: () => example("advanced"), bought: "Bought during the year", sold: ["Van (2.5 years old) (sold)", [3000000, 1732800, 0]] },
  ltd: {
    book: () => REGISTERS.lease(example("full")),
    bought: "Bought or leased during the year",
    sold: ["Van (2.5 years old) (sold)", [3000000, 1732800, 0]],
  },
};

for (const [product, { book, bought, sold }] of Object.entries(PRODUCTS)) {
  test(`${product}: the rows of each asset table add up to its total, and the tables to the Schedule sheet`, async ({ page }) => {
    await openAssets(page, product, book());
    const held = await addsUpTo(card(page, "Brought into the year"));
    const inYear = await addsUpTo(card(page, bought));
    expect(held.map((figure, column) => figure + inYear[column])).toEqual(await scheduleTotals(page));
    expect(await figuresOf(rowOf(card(page, "Brought into the year"), sold[0]))).toEqual(sold[1]);
  });

  test(`${product}: a bought asset has the name that its entry gives it, its supplier and its figures at the year end`, async ({
    page,
  }) => {
    await openAssets(page, product, book());
    const table = card(page, bought);
    await expect(table.locator("thead th")).toHaveText([
      "Date",
      "Asset",
      "Supplier",
      "Cost",
      "Depreciation at year end",
      "Written down at year end",
    ]);
    await expect(rowOf(table, "New laptop for development").locator("td")).toHaveText([
      "15 May 2025",
      "New laptop for development",
      "Dell",
      "£1,500.00",
      "£150.00",
      "£1,350.00",
    ]);
  });

  test(`${product}: an entry with no description gives its supplier alone, and a table with no asset has no total`, async ({ page }) => {
    const { book: kept, lines } = book();
    const undescribed = lines
      .filter((line) => line.accountMainID !== "fixed-asset-sales")
      .map(({ lineItemComment, ...line }) => (line.entryNumber === "TXN-0107" ? line : { ...line, lineItemComment }));
    const { fixedAssets, leases, ...rest } = kept;
    await openAssets(page, product, { book: rest, lines: undescribed });
    await expect(rowOf(card(page, "Bought during the year"), "Dell").locator("td").nth(1)).toHaveText("No description");
    await expect(card(page, "Brought into the year").locator("tbody tr")).toHaveText("No assets came into the year.");
    await expect(card(page, "Brought into the year").locator("tfoot")).toHaveCount(0);
  });

  test(`${product}: an asset bought and sold in the year has no written down value, and the rows still add up`, async ({ page }) => {
    await openAssets(page, product, withVanSold(book()));
    const held = await addsUpTo(card(page, "Brought into the year"));
    const inYear = await addsUpTo(card(page, bought));
    expect(held.map((figure, column) => figure + inYear[column])).toEqual(await scheduleTotals(page));
    await expect(page.locator("#view-root tbody tr").filter({ hasText: "(sold)" })).toHaveCount(1);
    const van = rowOf(card(page, bought), "Ford Transit Custom van (sold)");
    await expect(van.locator(".asset-said")).toHaveText("A van or lorry");
    const [cost, , writtenDown] = await figuresOf(van);
    expect([cost, writtenDown]).toEqual([3000000, 0]);
  });

  test(`${product}: the asset tables pass axe, keep the page from scrolling sideways and keep each date on one line`, async ({ page }) => {
    await openAssets(page, product, book());
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect((await new AxeBuilder({ page }).include("#view-root .panel-card").analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const lines = await card(page, bought)
        .locator("tbody td:first-child")
        .evaluateAll((cells) =>
          cells.map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return range.getClientRects().length;
          }),
        );
      expect(new Set(lines)).toEqual(new Set([1]));
    }
  });
}

test("ltd: an asset on a lease that starts in the year is in the list, with the lease and the cost that the lease gives it", async ({
  page,
}) => {
  await openAssets(page, "ltd", PRODUCTS.ltd.book());
  await expect(rowOf(card(page, "Bought or leased during the year"), "Office printer").locator("td")).toHaveText([
    "10 Apr 2025",
    /^Office printer\s*On a lease, LS-PRINTER$/,
    "—",
    // Twelve payments of £150 in advance at 2% a quarter, written off over the three years of the lease.
    "£1,618.03",
    "£539.34",
    "£1,078.68",
  ]);
});

test("ltd: a book with no lease has only bought assets under that heading", async ({ page }) => {
  await openAssets(page, "ltd", example("full"));
  await expect(card(page, "Bought during the year").locator("tbody tr")).toHaveCount(5);
  await addsUpTo(card(page, "Bought during the year"));
});

test("on a narrow phone, the words of the schedule's totals stand apart from their amounts", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await openAssets(page, "se", example("advanced"));
  const gaps = await card(page, "The schedule's own totals")
    .locator("tr")
    .evaluateAll((rows) =>
      rows.map((row) => {
        const [words, amount] = ["td:first-child", "td:last-child"].map((cell) => {
          const range = document.createRange();
          range.selectNodeContents(row.querySelector(cell));
          return range.getBoundingClientRect();
        });
        return amount.left - words.right;
      }),
    );
  expect(gaps.length).toBeGreaterThan(10);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(12);
});
