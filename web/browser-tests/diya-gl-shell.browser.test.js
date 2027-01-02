// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/diya-gl-shell.browser.test.js
//
// The shared shell (diya-gl/shell.js) against the BST manifest it mounts
// (diya-gl/products/bst.js): the tab strip, the empty state and the new-book
// form come from the manifest and nothing else; rkFor derives the keys S2
// prints from CELL_MAP alone; a manifest with a view nothing renders is
// refused; a product with no manifest on the site is refused by name; the
// headlines strip is fed the snapshot's own report; the header's two
// book-level controls are New and Save, with no link off the page; and
// five fixes shared across every product page -- a button's hover text
// against its tint fill, a form row at a narrow width, the toast against
// the mobile action bar, the entries grid's column count by journal, and
// touch targets that reach 44px only at a coarse pointer. An opened workbook
// shows the figures of its own accounts beside the ones worked out here.

import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import JSZip from "jszip";
import { startEmbeddedServer, startStaticServer } from "./serve.js";
import { s2 } from "./r-sources.js";
import { signInToSubmit } from "./submit-session.js";
import { downloadFromBookTab, groupOf, openView, showTab } from "./diya-gl-views.js";
import { CELL_MAP } from "../../app/products/bst.js";
import { parse as parseTOML } from "smol-toml";
import { buildNewBook } from "../../app/lib/diya-gl-new-book.js";
import { calculateFromDiyaGl } from "../../app/lib/diya-gl-calculator.js";
import { diyaGlToScenario } from "../../app/lib/diya-gl-loader.js";
import { writeBookJson } from "../../app/lib/diya-gl-interchange.js";
import { applyCellWrites, toExcelSerial } from "../../app/lib/spreadsheet-runner.js";
import { readXlsxCellValues } from "../../app/lib/xlsx-reader.js";
import { traderBook } from "../../app/test/helpers/ended-trade-book.js";
import {
  exampleFiles,
  openable,
  withCostTypedOver,
  withErrorIn,
  withInterestAnswer,
  withSaleChangedLater,
} from "../../app/test/helpers/typed-over-accounts.js";
import { linkedToCopy, readFromBoth, savedOn } from "../../app/test/helpers/second-copies.js";
import { withPayrollPoints } from "../../app/test/helpers/payroll-points.js";
import { asAnyYearPackage, entriesOfYear, todaysPackage } from "../../app/test/helpers/any-year-package.js";
import { workbookToOpen } from "../../app/test/helpers/workbook-stating-date.js";

const publicDir = path.join(process.cwd(), "web/diya-gl.co.uk/public");
const screenshotsDir = path.join(process.cwd(), "reports/screenshots");
fs.mkdirSync(screenshotsDir, { recursive: true });
const PROFIT_BRIDGE_SECTION = "section/accounting-profit-to-tax-profit-bridge/";
const MOBILE_PORTRAIT = { width: 390, height: 844 };
const EXAMPLE_KEY = "bst-scenario-basic";

let closeServer;
let baseUrl;

test.beforeAll(async () => {
  const server = await startStaticServer(publicDir, path.join(process.cwd(), "infra/main/resources/diya-gl-security-headers.json"));
  baseUrl = server.baseUrl;
  closeServer = server.close;
});

test.afterAll(async () => {
  await closeServer();
});

function bstUrl(search) {
  return `${baseUrl}/bst.html${search || ""}`;
}

async function openEmptyPage(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(bstUrl(), { waitUntil: "domcontentloaded" });
  await expect(page.locator(".empty-state")).toBeVisible();
}

async function openLoadedBook(page) {
  await openEmptyPage(page);
  await page.locator(`[data-example="${EXAMPLE_KEY}"]`).click();
  await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
}

function businessName(page) {
  return page.evaluate(() => window.DIYA_GL_SNAPSHOT.businessDetails.organizationIdentifier);
}

function parseMoney(text) {
  return Number(text.replace(/[£,\s]/g, ""));
}

// Calls window.DiyaGlPage.undo() directly instead of clicking #undo-btn:
// the button's click handler fires undoLastEdit and returns immediately, so
// a plain click can resolve before the recalculation it starts has landed.
// Awaiting the API call waits for the actual recalculation promise instead.
async function undo(page) {
  await page.evaluate(async () => {
    await window.DiyaGlPage.undo();
  });
}

test.describe("DIYA-GL books shell — the mounted manifest drives the page", () => {
  test("the tab strip lists the mounted manifest's views in order", async ({ page }) => {
    await openLoadedBook(page);
    const tabIds = await page.locator(".tab-btn[data-view]").evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("data-view")));
    const manifestIds = await page.evaluate(() => window.DiyaGlPage.manifest.views.map((v) => v.id));
    expect([...tabIds].sort()).toEqual(["summary", "checks", "book", ...manifestIds].sort());
    const groups = await page
      .locator(".tab-group")
      .evaluateAll((all) =>
        all.map((group) => [
          group.querySelector("button").textContent.trim(),
          [...group.querySelectorAll(".tab-btn")].map((tab) => tab.dataset.view),
        ]),
      );
    expect(groups).toEqual([
      ["Records", ["year", "stock", "fixed-assets", "debtors-creditors"]],
      ["Reports", ["profit-loss"]],
      ["Tax and filing", ["income-tax", "sa103s", "book"]],
      ["Details", ["business-details", "admin"]],
    ]);
    expect(manifestIds).toHaveLength(9);
    expect(await page.evaluate(() => window.DiyaGlPage.manifest.id)).toBe("bst");
  });

  test("the empty state's example buttons come from the product's example list, and an unknown example leads to them", async ({ page }) => {
    await openEmptyPage(page);
    const buttonKeys = await page.locator("[data-example]").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-example")));
    const manifestKeys = await page.evaluate(() => window.DiyaGlExamples[window.DiyaGlPage.manifest.id].map((e) => e.key));
    expect(buttonKeys).toEqual(manifestKeys);

    await page.goto(bstUrl("?example=nope"), { waitUntil: "domcontentloaded" });
    const message = page.locator("#empty-state-message");
    await expect(message).toHaveClass(/upload-error/);
    await expect(message).toHaveText('There is no example named "nope". Choose one from the list below.');
  });

  test("the new-book form renders the manifest's fields and builds a book of the manifest's product", async ({ page }) => {
    await openEmptyPage(page);
    await page.locator("#new-book-btn").click();
    await expect(page.locator("#new-book-form")).toBeVisible();

    const fields = await page.evaluate(() =>
      window.DiyaGlPage.manifest.newBook.fields.filter((f) => !f.kind).map((f) => ({ id: f.id, label: f.label, name: f.name })),
    );
    const inputIds = await page.locator("#new-book-form input").evaluateAll((inputs) => inputs.map((input) => input.id));
    expect(inputIds).toEqual(fields.map((f) => f.id));
    for (const field of fields) {
      await expect(page.locator(`#new-book-form label[for="${field.id}"]`)).toHaveText(field.label);
    }

    await page.locator("#new-book-name").fill("Acorn Trading");
    await page.locator("#new-book-year-end").fill("2026-03-31");
    await page.getByRole("button", { name: "Create book" }).click();
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });

    const built = await page.evaluate(() => ({
      product: window.DIYA_GL_SNAPSHOT.book.entityInformation["diya-gl:product"],
      schemaName: window.DiyaGlPage.manifest.schemaName,
      name: window.DIYA_GL_SNAPSHOT.book.entityInformation.organizationIdentifier,
    }));
    expect(built.product).toBe(built.schemaName);
    expect(built.name).toBe("Acorn Trading");
  });

  test("rkFor gives every CELL_MAP row the cell key and the section key S2 prints", async ({ page }) => {
    await openLoadedBook(page);
    const s2Keys = new Set(s2("examples/precision-code-ltd/bst").keys());

    const derived = await page.evaluate(
      (rows) =>
        rows.map(([sheet, cell]) => {
          // rkFor returns the attribute as markup, so it is read back off an
          // element the way a view's own figure carries it.
          const holder = document.createElement("span");
          holder.innerHTML = "<i" + window.DiyaGlPage.helpers.rkFor(sheet, cell) + "></i>";
          const raw = holder.firstChild.getAttribute("data-r-key");
          return { sheet, cell, keys: raw ? raw.split(" || ") : [] };
        }),
      CELL_MAP.map((row) => [row[0], row[1]]),
    );

    // Every row derives two keys, the cell key first.
    const derivedSections = new Set();
    let cellsInS2 = 0;
    for (const { sheet, cell, keys } of derived) {
      expect(keys, `${sheet}!${cell}`).toHaveLength(2);
      expect(keys[0]).toBe(`cell/${sheet}!${cell}`);
      expect(keys[1].startsWith("section/")).toBe(true);
      // S2 prints a row only when the cell has a value; where it does, the
      // row's section key must be the one S2 gives it.
      if (s2Keys.has(keys[0])) {
        cellsInS2++;
        expect(s2Keys.has(keys[1]), `${sheet}!${cell} -> ${keys[1]}`).toBe(true);
        derivedSections.add(keys[1]);
      }
    }
    expect(cellsInS2).toBeGreaterThan(100);

    // And S2's CELL_MAP-backed section keys are exactly the ones rkFor
    // derives: nothing S2 prints from CELL_MAP goes unkeyed.
    const s2Sections = [...s2Keys].filter((key) => key.startsWith("section/") && !key.startsWith(PROFIT_BRIDGE_SECTION));
    expect([...derivedSections].sort()).toEqual(s2Sections.sort());

    // A cell CELL_MAP does not name gives no key at all.
    expect(await page.evaluate(() => window.DiyaGlPage.helpers.rkFor("Profit & Loss Acc", "Z99"))).toBe("");
  });

  test("a manifest view without a renderer is refused at mount", async ({ page }) => {
    await openLoadedBook(page);
    const outcome = await page.evaluate(() =>
      window.DiyaGlPage.mount({ id: "broken", views: [{ id: "x", label: "X" }] }).then(
        () => ({ rejected: false }),
        (error) => ({ rejected: true, message: error.message, stillMounted: window.DiyaGlPage.manifest.id }),
      ),
    );
    expect(outcome.rejected).toBe(true);
    expect(outcome.message).toContain('"x"');
    expect(outcome.stillMounted).toBe("bst");
    await expect(page.locator(".tab-btn[data-view]")).toHaveCount(12);
  });

  test("loadManifest rejects for a product the site has no manifest for", async ({ page }) => {
    await openEmptyPage(page);
    const outcome = await page.evaluate(() =>
      window.DiyaGlPage.loadManifest("nope").then(
        () => ({ rejected: false }),
        (error) => ({ rejected: true, message: error.message }),
      ),
    );
    expect(outcome.rejected).toBe(true);
    expect(outcome.message).toContain("products/nope.js");
    expect(await page.evaluate(() => window.DiyaGlPage.manifest.id)).toBe("bst");
  });

  test("the headlines strip is fed the snapshot's own report", async ({ page }) => {
    await openLoadedBook(page);
    const fromReport = await page.evaluate(() => {
      const snapshot = window.DIYA_GL_SNAPSHOT;
      const headlines = snapshot.context.engine.headlinesFromReport(snapshot.report, snapshot.context.productMod.HEADLINES);
      return headlines.tiles.turnover.value;
    });
    await openView(page, "summary");
    const tile = parseMoney(await page.locator('[data-r-key="headline/turnover"]').textContent());
    expect(tile).toBe(fromReport);
    expect(fromReport).toBeGreaterThan(0);
  });

  for (const width of [1440, 390]) {
    test(`the Summary of a new book opens its first month, at ${width} wide`, async ({ page }) => {
      await openEmptyPage(page);
      await page.setViewportSize({ width, height: 900 });
      await page.locator("#new-book-btn").click();
      await page.locator("#new-book-name").fill("Acorn Trading");
      await page.locator("#new-book-year-end").fill("2026-03-31");
      await page.getByRole("button", { name: "Create book" }).click();
      await expect(page.locator("#app-title")).toContainText("Acorn Trading", { timeout: 30_000 });
      await openView(page, "summary");
      await expect(page.getByRole("heading", { name: "No entries yet" })).toBeVisible();
      await page.locator("[data-open-first-month]").click();
      await expect(page.locator('.tab-btn[aria-current="page"]')).toHaveAttribute("data-view", "year");
      const month = width === 390 ? '[data-month-card="2025-04"] > .month-card-head' : '.year-row[data-month="2025-04"]';
      await expect(page.locator(month)).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator(month)).toBeFocused();
    });
  }
});

test.describe("DIYA-GL books shell — the Book tab holds the book's own actions", () => {
  test("no product page links out to the download page or carries New, Save or a bottom action bar", async ({ page }) => {
    for (const file of ["bst.html", "se.html", "ltd.html", "taxi.html", "index.html"]) {
      await page.goto(`${baseUrl}/${file}`, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".app-topbar .app-mark")).toBeVisible();
      await expect(page.locator(".app-back")).toHaveCount(0);
      await expect(page.locator('a[href*="download.html"]')).toHaveCount(0);
      await expect(page.locator("#new-btn, #save-btn, #account-btn, #mobile-action-bar")).toHaveCount(0);
    }
  });

  test("the Book tab opens another book in place of the one loaded", async ({ page }) => {
    await openLoadedBook(page);
    await openView(page, "book");
    const open = page.locator("#view-root .book-open");
    await expect(open.locator('label[for="file-picker"]')).toHaveText("Choose a file");
    await expect(open.getByRole("button", { name: "Start a new book" })).toBeVisible();
    await expect(page.locator("#view-root .saved-books")).toHaveCount(0);

    const other = open.locator("[data-example]").nth(1);
    const otherKey = await other.getAttribute("data-example");
    await other.click();
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
    expect(new URL(page.url()).searchParams.get("example")).toBe(otherKey);
  });

  test("the address bar names the example only while the book is still that example", async ({ page }) => {
    await openLoadedBook(page);
    expect(new URL(page.url()).searchParams.get("example")).toBe(EXAMPLE_KEY);

    await openView(page, "business-details");
    expect(new URL(page.url()).searchParams.get("view")).toBe("business-details");

    const name = page.locator('[data-book-field="organizationIdentifier"]');
    await name.fill("Precision Code Trading Ltd");
    await name.press("Enter");
    await expect(page.locator("#app-title")).toContainText("Precision Code Trading Ltd");

    // The link would fetch the example, and the screen is no longer it.
    const changed = new URL(page.url()).searchParams;
    expect(changed.has("example")).toBe(false);
    expect(changed.get("open")).toBe(await page.evaluate(() => window.DiyaGlPage.bookId));

    await undo(page);
    await expect(page.locator("#app-title")).not.toContainText("Ltd");
    expect(new URL(page.url()).searchParams.get("example")).toBe(EXAMPLE_KEY);
  });

  test("the header and the Book tab", async ({ page }) => {
    await openLoadedBook(page);
    const toast = page.locator("#toast");
    await expect(toast).not.toHaveClass(/is-visible/, { timeout: 15_000 });
    await page.locator(".app-topbar").screenshot({ path: path.join(screenshotsDir, "ui-1-header-desktop.png") });
    await openView(page, "book");
    await page.screenshot({ path: path.join(screenshotsDir, "ui-1-book-tab-desktop.png"), fullPage: true });

    await page.setViewportSize(MOBILE_PORTRAIT);
    await page.screenshot({ path: path.join(screenshotsDir, "ui-1-book-tab-mobile.png") });
  });
});

test.describe("DIYA-GL books shell — cross-product contrast, layout and touch-target fixes", () => {
  function relativeLuminance([r, g, b]) {
    const channel = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  }
  function contrastRatio(a, b) {
    const l1 = relativeLuminance(a) + 0.05;
    const l2 = relativeLuminance(b) + 0.05;
    return l1 > l2 ? l1 / l2 : l2 / l1;
  }

  test(".btn:hover keeps 4.5:1 text contrast against its tint fill, on every product page", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const file of ["bst.html", "se.html", "ltd.html", "taxi.html"]) {
      await page.goto(`${baseUrl}/${file}`, { waitUntil: "domcontentloaded" });
      const btn = page.locator("#new-book-btn");
      await expect(btn, file).toBeVisible();
      await btn.hover();
      const colors = await btn.evaluate((el) => {
        const cs = getComputedStyle(el);
        const rgb = (text) =>
          text
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map(Number);
        return { fg: rgb(cs.color), bg: rgb(cs.backgroundColor) };
      });
      expect(contrastRatio(colors.fg, colors.bg), `${file}: ${colors.fg.join(",")} on ${colors.bg.join(",")}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("a 390px form row wraps the label full width instead of squeezing it beside the money box, on SA103S, SA103F and CT600", async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_PORTRAIT);
    const cases = [
      { file: "bst.html", example: "bst-scenario-basic", view: "sa103s" },
      { file: "se.html", example: "se-scenario-advanced", view: "sa103f" },
      { file: "ltd.html", example: "ltd-scenario-full", view: "ct600" },
    ];
    for (const c of cases) {
      await page.goto(`${baseUrl}/${c.file}?example=${c.example}`, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
      await openView(page, c.view);
      await expect(page.locator(".form-row").first()).toBeAttached();
      const rows = await page.locator(".form-row").evaluateAll((rowEls) =>
        rowEls.map((row) => {
          const label = row.querySelector(".form-row-label");
          if (!label) return null;
          const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
          return {
            width: label.getBoundingClientRect().width,
            lines: Math.round(label.getBoundingClientRect().height / lineHeight),
            rowRight: row.getBoundingClientRect().right,
          };
        }),
      );
      const withLabel = rows.filter(Boolean);
      // Every row's label gets the row's full width, not the ~130px column
      // that forced the longest labels to five lines, and the row never
      // pushes the money box past the viewport.
      for (const row of withLabel) {
        expect(row.width, `${c.file} ${c.view}`).toBeGreaterThan(240);
        expect(row.rowRight, `${c.file} ${c.view}`).toBeLessThanOrEqual(MOBILE_PORTRAIT.width);
      }
      // The turnover row is the note's own example: at the full label width
      // its text wraps to at most two lines, not five.
      expect(withLabel[0].lines, `${c.file} ${c.view} first row`).toBeLessThanOrEqual(2);
    }
    await page
      .locator(".form-section")
      .first()
      .screenshot({ path: path.join(screenshotsDir, "ui-2-form-row-390-after.png") });
  });

  async function entriesColumnsGeometry(page, file, example) {
    await page.goto(`${baseUrl}/${file}?example=${example}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
    const toggle = page.locator("#entries-toggle");
    if ((await toggle.count()) === 0) {
      await page.locator(".year-table tbody tr.year-row").first().click();
    }
    await expect(toggle).toBeAttached();
    if ((await toggle.innerText()).includes("Show entries")) {
      await toggle.click();
    }
    return page.locator(".entries-columns").evaluate((el) => ({
      children: el.children.length,
      tracks: getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length,
    }));
  }

  test("every journal takes the whole row, one or two of them", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const se = await entriesColumnsGeometry(page, "se.html", "se-scenario-advanced");
    expect(se.children, "SE shows one of its five journals at a time").toBe(1);
    expect(se.tracks, "a single journal takes the whole row").toBe(1);

    const bst = await entriesColumnsGeometry(page, "bst.html", "bst-scenario-basic");
    expect(bst.children, "BST's two journals both show").toBe(2);
    expect(bst.tracks, "each journal takes the whole row").toBe(1);
  });

  test.describe("coarse pointer", () => {
    test.use({ hasTouch: true });

    test("under-44px controls reach 44px at a coarse pointer", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}/bst.html?example=${EXAMPLE_KEY}`, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });

      const selectorsByView = {
        year: [".year-row", ".all-categories-toggle"],
        checks: [".checks-passing > details > summary"],
        summary: [".headline-legend-item", ".headline-table-toggle"],
      };
      for (const [viewId, selector] of Object.entries(selectorsByView).flatMap(([view, list]) => list.map((item) => [view, item]))) {
        await openView(page, viewId);
        const el = page.locator(selector).first();
        await expect(el, selector).toBeAttached();
        const height = await el.evaluate((node) => node.getBoundingClientRect().height);
        expect(height, selector).toBeGreaterThanOrEqual(44);
      }
    });
  });

  test("a fine pointer keeps the smaller desktop sizes the coarse-pointer media query never touches", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/bst.html?example=${EXAMPLE_KEY}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
    const height = await page
      .locator(".year-row")
      .first()
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(height).toBeLessThan(44);
  });
});

const fileMenu = (page) => page.locator("#file-menu");
const saveStatus = (page) => page.locator("#save-status");
const focusedText = (page) => page.evaluate(() => document.activeElement.textContent.trim());

async function createBook(page) {
  await openEmptyPage(page);
  await page.locator("#new-book-btn").click();
  await page.locator("#new-book-name").fill("Acorn Trading");
  await page.locator("#new-book-year-end").fill("2026-03-31");
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.locator("#app-title")).toContainText("Acorn Trading", { timeout: 30_000 });
}

async function removeFirstLine(page) {
  await page.evaluate(() => window.DiyaGlPage.setLines(window.DiyaGlPage.currentBook().lines.slice(1), "remove the first line"));
}
const lineCount = (page) => page.evaluate(() => window.DiyaGlPage.currentBook().lines.length);

test.describe("DIYA-GL books shell — the File menu", () => {
  test("works by keyboard: Down opens it at its first item, arrows go round, and Escape gives the focus back", async ({ page }) => {
    await openLoadedBook(page);
    await page.locator("#file-menu-btn").focus();
    await page.keyboard.press("ArrowDown");
    await expect(fileMenu(page)).toBeVisible();
    await expect(page.locator("#file-menu-btn")).toHaveAttribute("aria-expanded", "true");
    expect(await focusedText(page)).toBe("New");
    await page.keyboard.press("ArrowUp");
    expect(await focusedText(page)).toBe("Use it offline");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    expect(await focusedText(page)).toBe("Open");
    await page.keyboard.press("End");
    expect(await focusedText(page)).toBe("Use it offline");
    await page.keyboard.press("Home");
    expect(await focusedText(page)).toBe("New");
    await page.keyboard.press("Escape");
    await expect(fileMenu(page)).toBeHidden();
    await expect(page.locator("#file-menu-btn")).toBeFocused();
    await expect(page.locator("#file-menu-btn")).toHaveAttribute("aria-expanded", "false");
  });

  test("a press elsewhere closes it, and so does opening a group of views", async ({ page }) => {
    await openLoadedBook(page);
    await page.locator("#file-menu-btn").click();
    await page.locator("#view-root h2").click();
    await expect(fileMenu(page)).toBeHidden();
    await page.locator("#file-menu-btn").click();
    await page.locator(groupOf("business-details")).click();
    await expect(fileMenu(page)).toBeHidden();
    await expect(page.locator('.tab-btn[data-view="business-details"]')).toBeVisible();
  });

  test("each item goes to its own part of the page, with the book still open", async ({ page }) => {
    await openLoadedBook(page);
    const pick = async (name) => {
      await page.locator("#file-menu-btn").click();
      await fileMenu(page).getByText(name, { exact: true }).click();
    };
    await pick("Download a copy");
    await expect(page.locator("#book-downloads-heading")).toBeFocused();
    await pick("Open");
    await expect(page.locator("#start-open-heading")).toBeFocused();
    await pick("Use it offline");
    await expect(page.locator("#start-offline")).toHaveAttribute("open", "");
    await pick("New");
    await expect(page.locator('#view-root [name="business-kind"], #view-root #new-book-name').first()).toBeVisible();
    await expect(page.locator("#app-title")).toContainText("Precision Code Trading");
  });

  test("the start page's menu offers no download", async ({ page }) => {
    await openEmptyPage(page);
    await page.locator("#file-menu-btn").click();
    await expect(fileMenu(page).locator(".menu-item")).toHaveText(["New", "Open", "Use it offline"]);
    await expect(saveStatus(page)).toHaveText("");
  });

  test("under Submit's /accounting/ it links to the person's DIYA-GL books", async ({ page, context }) => {
    const submit = await startEmbeddedServer();
    await signInToSubmit(context);
    await page.goto(`${submit.accountingUrl}/bst.html?example=${EXAMPLE_KEY}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
    await page.locator("#file-menu-btn").click();
    await expect(fileMenu(page).getByRole("link", { name: "Your DIYA-GL books" })).toHaveAttribute("href", /\/accounting\/$/);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} wide`).toBe(width);
    }
    await submit.close();
  });
});

async function expectFrameFitsAndPasses(page, site) {
  await page.goto(`${site}/ltd.html?example=ltd-scenario-full`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
  await removeFirstLine(page);
  await expect(saveStatus(page)).toHaveText(/^Saved/);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const opener of ["#file-menu-btn", groupOf("ct600")]) {
      await page.locator(opener).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${opener} at ${width}`).toBe(width);
      const results = await new AxeBuilder({ page }).include(".app-topbar").include("#sheet-tabs").analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      await page.keyboard.press("Escape");
    }
  }
}

test.describe("DIYA-GL books shell — a view that reads as a form", () => {
  const FORMS = {
    ltd: ["ltd-scenario-full", ["business-details", "admin", "accounts", "corporation-tax", "ct600", "vat-returns", "payroll"]],
    se: ["se-scenario-advanced", ["business-details", "admin", "vat", "income-tax", "sa103s", "sa103f", "quarterly", "payroll"]],
    bst: ["bst-scenario-basic", ["business-details", "admin", "income-tax", "sa103s"]],
    taxi: ["taxi-scenario-basic", ["business-details", "admin", "tax-computation", "sa103s", "quarterly"]],
  };
  for (const [product, [example, views]] of Object.entries(FORMS)) {
    test(`stands in the middle of the app with its parts one width, on ${product}`, async ({ page }) => {
      await page.goto(`${baseUrl}/${product}.html?example=${example}`, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
      for (const width of [1920, 1280, 768, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const view of views) {
          await openView(page, view);
          await expect(page.locator("#view-root .panel-card, #view-root .form-render, #view-root table").first()).toBeVisible();
          const name = `${view} at ${width}`;
          const at = await page.locator("#view-root").evaluate((root) => {
            const sides = (node) => [node.getBoundingClientRect().left, node.getBoundingClientRect().right];
            const cards = [...root.querySelectorAll(":scope > .form-render, :scope > .panel-card")].map(sides);
            return { root: sides(root), cards, app: sides(document.getElementById("app")) };
          });
          expect(at.root[0] - at.app[0], name).toBeCloseTo(at.app[1] - at.root[1], 0);
          for (const [left, right] of at.cards) expect([left, right], name).toEqual([at.root[0] + 16, at.root[1] - 16]);
          const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(sideways, name).toBeLessThanOrEqual(0);
        }
      }
      await page.setViewportSize({ width: 1920, height: 900 });
      await openView(page, "year");
      expect((await page.locator("#view-root").boundingBox()).width).toBe(1920);
    });
  }
});

test.describe("DIYA-GL books shell — the header", () => {
  test("a group's views open by keyboard, and the focus stays on the group", async ({ page }) => {
    await openLoadedBook(page);
    await page.locator(groupOf("sa103s")).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator('.tab-btn[data-view="sa103s"]')).toHaveAttribute("aria-current", "page");
    expect(new URL(page.url()).searchParams.get("view")).toBe("sa103s");
    await expect(page.locator(groupOf("sa103s"))).toBeFocused();
    await expect(await showTab(page, "sa103s")).toHaveAttribute("href", /view=sa103s/);
  });

  test("the save status names an example, then the time of the save of a change", async ({ page }) => {
    await openLoadedBook(page);
    await expect(saveStatus(page)).toHaveText("Example, not saved");
    await removeFirstLine(page);
    await expect(saveStatus(page)).toHaveText(/^Saved in this browser \d\d:\d\d$/);
  });

  test("a book that this browser cannot keep says so, and the words lead to the download", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { configurable: true, get: () => undefined });
    });
    await createBook(page);
    await expect(saveStatus(page)).toHaveText("Not saved: download a copy");
    await saveStatus(page).getByRole("button").click();
    await expect(page.locator("#book-downloads-heading")).toBeFocused();
  });

  test("Redo puts back what Undo took away, by button and by key, until the next change", async ({ page }) => {
    await openLoadedBook(page);
    const before = await lineCount(page);
    await removeFirstLine(page);
    await expect(page.locator("#redo-btn")).toBeHidden();
    await page.locator("#undo-btn").click();
    await expect.poll(() => lineCount(page)).toBe(before);
    await expect(page.locator("#undo-btn")).toBeHidden();
    await expect(page.locator("#redo-btn")).toBeFocused();
    await page.locator("#redo-btn").click();
    await expect.poll(() => lineCount(page)).toBe(before - 1);
    await expect(page.locator("#toast")).toContainText("Redid: remove the first line.");
    await expect(page.locator("#undo-btn")).toBeFocused();

    await page.keyboard.press("Control+z");
    await expect.poll(() => lineCount(page)).toBe(before);
    await page.keyboard.press("Control+Shift+Z");
    await expect.poll(() => lineCount(page)).toBe(before - 1);
    await page.keyboard.press("Control+z");
    await expect(page.locator("#redo-btn")).toBeVisible();
    await removeFirstLine(page);
    await expect(page.locator("#redo-btn")).toBeHidden();
  });

  test("Help in the bar and in the footer opens the manual of the product on screen", async ({ page }) => {
    const hrefs = () => page.locator("[data-help-link]").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    const guide = (name) => Array(2).fill(`https://spreadsheets.diyaccounting.co.uk/guides/${name}.html`);
    for (const product of ["bst", "se", "taxi", "ltd"]) {
      await page.goto(`${baseUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".empty-state")).toBeVisible();
      expect(await hrefs()).toEqual(guide(product));
    }
    await page.goto(`${baseUrl}/index.html`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".empty-state")).toBeVisible();
    expect(await hrefs()).toEqual(guide("index"));
    await page.goto(`${baseUrl}/index.html?example=taxi-scenario-basic`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
    expect(await hrefs()).toEqual(guide("taxi"));
  });

  test("an opened workbook says where its changes go, until the note is closed", async ({ page }) => {
    await openEmptyPage(page);
    await page.locator("#file-picker").setInputFiles(path.join(process.cwd(), "examples/bst-latest/GB_Accounts_Basic_Sole_Trader.xlsx"));
    await expect(page.locator("#workbook-note")).toContainText("Changes stay in this book; download a copy to get a workbook.", {
      timeout: 60_000,
    });
    await openView(page, "stock");
    await page.locator("#workbook-note-close").click();
    await openView(page, "year");
    await expect(page.locator("#workbook-note")).toHaveCount(0);
  });

  test("a package's button shows the work and takes no second press until the download is made", async ({ page, context }) => {
    const submit = await startEmbeddedServer();
    await signInToSubmit(context);
    await page.goto(`${submit.accountingUrl}/bst.html?example=${EXAMPLE_KEY}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
    let downloads = 0;
    page.on("download", () => (downloads += 1));
    await openView(page, "book");
    const button = page.locator('[data-download="package"]');
    // The two presses and the reading happen in one task, before the package can be made.
    const during = await button.evaluate((el) => {
      el.click();
      el.click();
      return { off: el.getAttribute("aria-disabled"), text: el.textContent };
    });
    expect(during).toEqual({ off: "true", text: "Making the spreadsheet package\u2026 0s" });
    await expect(button).toHaveText("Spreadsheet package (.zip)", { timeout: 60_000 });
    await expect(button).not.toHaveAttribute("aria-disabled", /.*/);
    await expect.poll(() => downloads).toBe(1);
    await submit.close();
  });

  for (const colorScheme of ["light", "dark"]) {
    test(`the header and its open menus pass axe and fit the page at 1440, 390 and 320 wide, ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await expectFrameFitsAndPasses(page, baseUrl);
    });

    test(`under Submit's /accounting/ the header and its open menus pass axe and fit the page, ${colorScheme}`, async ({
      page,
      context,
    }) => {
      const submit = await startEmbeddedServer();
      await signInToSubmit(context);
      await page.emulateMedia({ colorScheme });
      await expectFrameFitsAndPasses(page, submit.accountingUrl);
      await submit.close();
    });
  }
});

// ============================== the final date of trading ==============================

const FIELD = "diya-gl:finalTradingDate";
const TAX_DATA = parseTOML(fs.readFileSync(path.join(process.cwd(), "app/data/se-2026-2027.toml"), "utf8"));
const RETURN_SHEET = { se: "SE Full", bst: "SE Short", taxi: "SE Short" };

let closeBooksServer;
let booksUrl;

// One asset sold for less than its value and one for more, and one kept.
function bookWithSales(product) {
  if (product !== "se") {
    const assets = [
      { row: "held", value: 3000, soldFor: 1000 },
      { row: "held", value: 900, soldFor: 1400 },
      { row: "held", value: 5000 },
    ];
    return traderBook(product, assets);
  }
  const book = buildNewBook({ product, businessName: "Example Trader", yearEnd: "2027-03-31", vatRegistered: false }, TAX_DATA);
  book.accounts.sales["fixed-asset-sales"] ??= { accountMainDescription: "Fixed asset disposals" };
  const sale = (index, accountMainID, amount, assetID) => ({
    entryNumber: `S-${index}`,
    sourceJournalID: "sales",
    postingDate: "2026-09-01",
    accountMainID,
    amount,
    documentType: "invoice",
    documentReference: `R-${index}`,
    detailComment: "Example",
    taxCode: "NA",
    taxRate: 0,
    ...(assetID && { "diya-gl:assetID": assetID }),
  });
  book.fixedAssets = [3000, 900, 5000].map((taxWrittenDownValue, index) => ({
    assetID: `A-${index + 1}`,
    class: "plantMachinery",
    description: `Asset ${index + 1}`,
    cost: 9000,
    accumulatedDepreciation: 1000,
    taxWrittenDownValue,
  }));
  const lines = [sale(1, "sales-product-a", 20000), sale(2, "fixed-asset-sales", 1000, "A-1"), sale(3, "fixed-asset-sales", 1400, "A-2")];
  return { book, lines };
}

const dateField = (page) => page.getByLabel("Final date of trading");
const shown = (page, sheet) =>
  page.evaluate((name) => {
    const { book, results } = window.DIYA_GL_SNAPSHOT;
    return JSON.parse(JSON.stringify({ book, figures: results[name] }));
  }, sheet);

async function openFile(page, product, name, bytes) {
  await page.goto(`${booksUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".empty-state")).toBeVisible();
  await page.locator("#file-picker").setInputFiles({ name, mimeType: "application/octet-stream", buffer: bytes });
  await openView(page, "business-details");
}

async function type(page, text, message) {
  await dateField(page).fill(text);
  await dateField(page).press("Tab");
  await expect(page.locator("#toast")).toContainText(message);
}

async function bytesOf(page, words) {
  const chunks = [];
  for await (const chunk of await (await downloadFromBookTab(page, words)).createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

for (const product of ["se", "bst", "taxi"]) {
  test.describe(`the final date of trading on the ${product} page`, () => {
    test.beforeAll(async () => {
      const server = await startEmbeddedServer();
      booksUrl = server.accountingUrl;
      closeBooksServer = server.close;
    });
    test.beforeEach(async ({ context }) => {
      await signInToSubmit(context);
    });
    test.afterAll(async () => {
      await closeBooksServer();
    });

    test("is typed, gives the calculator's figures, and is cleared again", async ({ page }) => {
      const { book, lines } = bookWithSales(product);
      await openFile(page, product, "book.json", Buffer.from(writeBookJson(book, lines)));
      await expect(dateField(page)).toHaveValue("");
      const before = await bytesOf(page, "JSON (.json)");

      const { periodCoveredStart, periodCoveredEnd } = book.documentInfo;
      for (const outside of ["2026-03-31", "2027-04-06"]) {
        await type(page, outside, "The date must be in the accounting year, from ");
        await expect(dateField(page)).toHaveValue("");
      }
      expect((await shown(page, RETURN_SHEET[product])).book.entityInformation).not.toHaveProperty([FIELD]);
      expect(periodCoveredStart < "2026-12-31" && periodCoveredEnd > "2026-12-31").toBe(true);

      await type(page, "2026-12-31", "Changed Final date of trading.");
      const stated = structuredClone(book);
      stated.entityInformation[FIELD] = "2026-12-31";
      const scenario = diyaGlToScenario(stated, lines, product);
      const expected = calculateFromDiyaGl(stated, lines, product, TAX_DATA, { ...scenario, ...scenario.expected });
      const page1 = await shown(page, RETURN_SHEET[product]);
      expect(page1.book.entityInformation[FIELD]).toBe("2026-12-31");
      expect(page1.figures).toEqual(JSON.parse(JSON.stringify(expected[RETURN_SHEET[product]])));

      await page.getByLabel("Year end").fill("2026-11-30");
      await page.getByLabel("Year end").press("Tab");
      await expect(page.locator("#toast")).toContainText("The final date of trading, 31 Dec 2026, is outside that year.");

      await type(page, "", "Cleared Final date of trading.");
      const cleared = JSON.parse(await bytesOf(page, "JSON (.json)"));
      expect(cleared.book["diya-gl:history"].map(({ op }) => op)).toEqual(["change Final date of trading", "clear Final date of trading"]);
      delete cleared.book["diya-gl:history"];
      expect(cleared).toEqual(JSON.parse(before));
    });

    test("stays over a reload, a saved book and a downloaded workbook", async ({ page }) => {
      const { book, lines } = bookWithSales(product);
      await openFile(page, product, "book.json", Buffer.from(writeBookJson(book, lines)));
      await type(page, "2026-12-31", "Changed Final date of trading.");
      const stated = await shown(page, RETURN_SHEET[product]);

      await page.reload({ waitUntil: "domcontentloaded" });
      await openView(page, "business-details");
      await expect(dateField(page)).toHaveValue("31 Dec 2026");
      expect(await shown(page, RETURN_SHEET[product])).toEqual(stated);

      const [json, spreadsheets] = [await bytesOf(page, "JSON (.json)"), await bytesOf(page, "Spreadsheet package (.zip)")];
      for (const [name, bytes] of [
        ["book.json", json],
        ["package.zip", spreadsheets],
      ]) {
        await openFile(page, product, name, bytes);
        await expect(dateField(page)).toHaveValue("31 Dec 2026");
        await expect(page.locator("#final-date-note")).toHaveCount(0);
        expect((await shown(page, RETURN_SHEET[product])).figures, name).toEqual(stated.figures);
      }
    });

    test("comes from the workbook, and one outside the year is left out with a note", async ({ page }) => {
      const blank = await workbookToOpen(product, { stated: false });
      await openFile(page, product, blank.name, blank.bytes);
      await expect(dateField(page)).toHaveValue("");
      await expect(page.locator("#final-date-note")).toHaveCount(0);
      const year = Number((await shown(page, RETURN_SHEET[product])).book.documentInfo.periodCoveredStart.slice(0, 4));

      const { name, bytes } = await workbookToOpen(product, { stated: true, on: toExcelSerial(year, 12, 31) });
      await openFile(page, product, name, bytes);
      await expect(dateField(page)).toHaveValue(`31 Dec ${year}`);

      const { bytes: altered } = await workbookToOpen(product, { stated: true, on: toExcelSerial(year - 1, 1, 31) });
      await openFile(page, product, name, altered);
      await expect(dateField(page)).toHaveValue("");
      await expect(page.locator("#final-date-note")).toContainText("is outside its accounting year, so this page left it out.");
      await type(page, `${year}-12-31`, "Changed Final date of trading.");
      await expect(page.locator("#final-date-note")).toHaveCount(0);
      await type(page, "", "Cleared Final date of trading.");
      await page.locator("#final-date-note-close").click();
      await expect(page.locator("#final-date-note")).toHaveCount(0);
    });

    test("comes from the workbook when it is typed as words, and words that are no date are quoted in the note", async ({ page }) => {
      const blank = await workbookToOpen(product, { stated: false });
      await openFile(page, product, blank.name, blank.bytes);
      const year = Number((await shown(page, RETURN_SHEET[product])).book.documentInfo.periodCoveredStart.slice(0, 4));

      const { name, bytes } = await workbookToOpen(product, { stated: true, on: `31 December ${year}` });
      await openFile(page, product, name, bytes);
      await expect(dateField(page)).toHaveValue(`31 Dec ${year}`);
      await expect(page.locator("#final-date-note")).toHaveCount(0);

      const { bytes: unclear } = await workbookToOpen(product, { stated: true, on: "some time in winter" });
      await openFile(page, product, name, unclear);
      await expect(dateField(page)).toHaveValue("");
      await expect(page.locator("#final-date-note")).toContainText('is "some time in winter", which is not a date in its accounting year');
    });
  });
}

// ── The accounts of an opened workbook beside the figures worked out here ──

const agreementNote = (page) => page.locator("#agreement-note");
const agreementRows = (page) => agreementNote(page).locator("tbody");

async function openOnSite(page, product, name, bytes) {
  await page.goto(`${baseUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
  await page.locator("#file-picker").setInputFiles({ name, mimeType: "application/octet-stream", buffer: bytes });
  await openView(page, "business-details");
}

async function openPackage(page, product, files) {
  const { name, bytes } = await openable(files);
  await openOnSite(page, product, name, bytes);
}

// ── The rows of an opened workbook that the book leaves out ──

const leftOutNote = (page) => page.locator("#left-out-note");
const JUNE = toExcelSerial(2026, 6, 9);

// Rows below the example's own: one with no date, and a purchase with a letter
// that no chart has. The Company's year of example entries ends in February.
const UNREADABLE = {
  bst: {
    sheet: "PurchasesJun",
    cells: { B250: "Hill", E250: "o", G250: 40, A252: JUNE, B252: "Dale", E252: "zz", G252: 50 },
    rows: [250, 252],
  },
  taxi: {
    sheet: "PurchasesJun",
    cells: { B190: "Hill", D190: "o", F190: 40, A192: JUNE, B192: "Dale", D192: "zz", F192: 50 },
    rows: [190, 192],
  },
  se: {
    file: "Purchases.xlsx",
    sheet: "Jun",
    cells: { B250: "Hill", F250: "o", G250: 40, A252: JUNE, B252: "Dale", F252: "zz", G252: 50 },
    rows: [250, 252],
  },
  ltd: {
    file: "Purchases.xlsx",
    sheet: "Jun",
    cells: { B250: "Hill", E250: "o", F250: 40, A252: JUNE, B252: "Dale", E252: "zz", F252: 50 },
    rows: [250, 252],
  },
};

async function withUnreadableRows(product) {
  const files = exampleFiles(product);
  const { sheet, cells, file = Object.keys(files)[0] } = UNREADABLE[product];
  return { file, files: { ...files, [file]: await applyCellWrites(files[file], { [sheet]: cells }) } };
}

for (const product of ["bst", "taxi", "se", "ltd"]) {
  test(`the ${product} page names the rows of a workbook that it could not read, until the note is closed`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    const { file, files } = await withUnreadableRows(product);
    const { sheet, rows } = UNREADABLE[product];
    await openPackage(page, product, files);
    await openView(page, "year");
    const note = leftOutNote(page);
    await expect(note).toContainText(
      "1 row of the workbook is left out. 1 row counts in a general account, because the letter is missing or unknown. " +
        "Type what is left out into this book, or put it right in the workbook and open that again.",
    );
    await note.locator("summary").click();
    const entries = await note.locator("tbody").allTextContents();
    expect(entries.sort()).toEqual([
      `It has no date${file.startsWith("GB_") ? "" : `${file}, `}${sheet}, row ${rows[0]}£40.00`,
      expect.stringMatching(
        new RegExp(`^Its letter is "zz", which the sheet does not have, so it counts in other .*row ${rows[1]}£50\\.00$`),
      ),
    ]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const { violations } = await new AxeBuilder({ page }).include("#left-out-note").analyze();
    expect(violations).toEqual([]);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `left-out-${product}.png`), fullPage: true });
    await page.locator("#left-out-note-close").click();
    await expect(note).toHaveCount(0);
  });
}

for (const product of ["se", "ltd"]) {
  test(`the ${product} page names what the payroll of a workbook holds and the book does not, in the same note`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await openPackage(page, product, await withPayrollPoints(product));
    await openView(page, "year");
    const note = leftOutNote(page);
    await expect(note.locator("span").first()).toHaveText("The payroll of the workbook has 2 points to look at.");
    await note.locator("summary").click();
    await expect(note.locator("tbody")).toHaveText([
      /^The wages of \w+ \d{4} are typed in the accounts, .*Financialaccounts\.xlsx, Wages[Ii]nterface, row 5£[\d,.]+$/,
      /^The sheet does not know the kind of statutory pay "SMP ", .*Payslips\.xlsx, Apr, row 51No difference$/,
    ]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include("#left-out-note").analyze()).violations).toEqual([]);
    if (process.env.SHOTS_TO)
      await page.screenshot({ path: path.join(process.env.SHOTS_TO, `not-carried-${product}.png`), fullPage: true });
    await page.locator("#left-out-note-close").click();
    await expect(note).toHaveCount(0);
    await openView(page, "business-details");
    await openView(page, "year");
    await expect(note).toHaveCount(0);
  });

  test(`a whole ${product} package has no such note`, async ({ page }) => {
    await openPackage(page, product, exampleFiles(product));
    await openView(page, "year");
    await expect(page.locator("#workbook-note")).toBeVisible();
    await expect(leftOutNote(page)).toHaveCount(0);
  });
}

// ── The package that a workbook is ──

const OCTOBER = "2026-10-31";
const anyYearPackage = async (typed) => asAnyYearPackage(await todaysPackage(OCTOBER, entriesOfYear(OCTOBER)), OCTOBER, { typed });

async function chooseFiles(page, product, files) {
  const { name, bytes } = await openable(files);
  await page.goto(`${baseUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".empty-state")).toBeVisible();
  await page.locator("#file-picker").setInputFiles({ name, mimeType: "application/zip", buffer: bytes });
}

const MONTH_TABS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];

// The Company package whose month tabs carry the year, such as Apr23, which DIYA-GL does not read.
async function packageWithYearsInTabs() {
  const named = (tab) => {
    const month = MONTH_TABS.indexOf(tab);
    return month === -1 ? tab : `${tab}${month > 8 ? 24 : 23}`;
  };
  const files = await todaysPackage("2026-03-31");
  const renamed = Object.entries(files).map(async ([name, bytes]) => {
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("xl/workbook.xml").async("string");
    zip.file(
      "xl/workbook.xml",
      xml.replace(/(<sheet [^>]*?name=")([^"]*)/g, (match, before, tab) => before + named(tab)),
    );
    return [name, await zip.generateAsync({ type: "uint8array" })];
  });
  return Object.fromEntries(await Promise.all(renamed));
}

for (const width of [1440, 390, 320]) {
  test(`an older package has a link to what DIYA-GL opens, inside the message box, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await chooseFiles(page, "ltd", await packageWithYearsInTabs());
    await expect(page.locator("#empty-state-message")).toContainText("This is one of our older packages: Company, year to 31 March 2024.");
    const link = page.getByRole("link", { name: "Does DIYA-GL open my package or my book?" });
    await expect(link).toHaveAttribute("href", "https://spreadsheets.diyaccounting.co.uk/guides/what-diya-gl-opens.html");
    const [box, message] = await Promise.all([link.boundingBox(), page.locator("#empty-state-message").boundingBox()]);
    expect(box.y).toBeGreaterThan(message.y);
    expect(box.y + box.height).toBeLessThanOrEqual(message.y + message.height);
    expect(box.x).toBeGreaterThanOrEqual(message.x);
    expect(box.x + box.width).toBeLessThanOrEqual(message.x + message.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include(".start-choice").analyze()).violations).toEqual([]);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `older-package-${width}.png`) });
  });
}

test("another refusal has no link to what DIYA-GL opens", async ({ page }) => {
  await chooseFiles(page, "ltd", { "Sales.xlsx": (await todaysPackage("2026-03-31"))["Sales.xlsx"] });
  await expect(page.locator("#empty-state-message")).toHaveClass(/upload-error/);
  await expect(page.getByRole("link", { name: "Does DIYA-GL open my package or my book?" })).toHaveCount(0);
});

test("a Company package for any year end opens, and the page says which package it is", async ({ page }) => {
  await openPackage(page, "ltd", await anyYearPackage(OCTOBER));
  await openView(page, "year");
  await expect(page.locator("#workbook-note")).toHaveText(
    /^Company package with tabs Month 01 to Month 12, year to 31 October 2026\.\s*Changes stay in this book; download a copy to get a workbook\.\s*Close this note$/,
  );
  const { period, sales, cellsRead } = await page.evaluate(() => {
    const { book, lines, context } = window.DIYA_GL_SNAPSHOT;
    return {
      period: book.documentInfo.periodCoveredEnd,
      sales: lines.filter((line) => line.sourceJournalID === "sales").length,
      cellsRead: context.linkLayer.length,
    };
  });
  expect(new Date(period).toISOString().slice(0, 10)).toBe(OCTOBER);
  expect(sales).toBe(3);
  expect(cellsRead).toBeGreaterThan(0);
});

for (const [product, note] of [
  ["bst", "Basic Sole Trader workbook with tabs SalesApr to SalesMar, year to 5 April 2027."],
  ["taxi", "Taxi Driver workbook with the heading Cars bought in the year, year to 5 April 2027."],
]) {
  test(`${product}: the note names the package by the date that its sheet shows`, async ({ page }) => {
    await openPackage(page, product, exampleFiles(product));
    await openView(page, "year");
    await expect(page.locator("#workbook-note")).toContainText(note);
  });
}

test("a package whose entries have no date that can be read is asked about", async ({ page }) => {
  const entries = entriesOfYear(OCTOBER);
  for (const months of Object.values(entries)) {
    for (const cells of Object.values(months)) for (const ref of Object.keys(cells)) if (/^[AS]\d/.test(ref)) cells[ref] = "3rd";
  }
  await chooseFiles(page, "ltd", await asAnyYearPackage(await todaysPackage(OCTOBER, entries), OCTOBER));
  const dialog = page.locator("#year-end-dialog");
  await expect(dialog).toContainText("none of its entries has a date that we can read. What is the year end?", { timeout: 60_000 });
  await expect(dialog.getByLabel("Year end, such as 31 March 2026")).toHaveValue("31 October 2026");
});

test("a year end that is not the one of the entries is asked about, and the answer opens the package", async ({ page }) => {
  const files = await anyYearPackage("2026-04-30");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await chooseFiles(page, "ltd", files);
    const dialog = page.locator("#year-end-dialog");
    await expect(dialog).toContainText("This workbook has a year end of 30 April 2026", { timeout: 60_000 });
    await expect(dialog.getByLabel("Year end, such as 31 March 2026")).toHaveValue("31 October 2026");
    await expect(dialog.getByLabel("Year end, such as 31 March 2026")).toBeFocused();
    await expect(dialog.getByText("What is the year end?")).toHaveCount(1);
    expect((await new AxeBuilder({ page }).include("#year-end-dialog").analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.locator("#year-end-answer").fill("winter");
  await page.locator("#year-end-go").click();
  await expect(page.locator("#year-end-message")).toContainText("Type the year end as a day, a month and a year");
  await expect(page.locator("#year-end-answer")).toBeFocused();
  await page.locator("#year-end-answer").fill("31 October 2026");
  await page.locator("#year-end-go").click();
  await openView(page, "year");
  await expect(page.locator("#workbook-note")).toContainText("year to 31 October 2026");

  await chooseFiles(page, "ltd", files);
  await page.locator("#year-end-cancel").click({ timeout: 60_000 });
  await expect(page.locator("#empty-state-message")).toHaveText(
    "package.zip is not open, because it needs a year end. Open it again to give one.",
  );

  await chooseFiles(page, "ltd", files);
  await page.locator("#year-end-answer").fill("31 October 2027", { timeout: 60_000 });
  await page.locator("#year-end-go").click();
  const refusal = page.locator("#year-end-message");
  await expect(refusal).toContainText("so they do not fit a year to 31 October 2027. Choose the year end again", { timeout: 60_000 });
  await expect(page.locator("#year-end-answer")).toHaveValue("31 October 2027");
  await page.locator("#year-end-answer").fill("30 October 2026");
  await page.locator("#year-end-go").click();
  await expect(refusal).toContainText("its year does not end on 30 October 2026", { timeout: 60_000 });
  await page.locator("#year-end-answer").fill("31 October 2026");
  await page.locator("#year-end-go").click();
  await openView(page, "year");
  await expect(page.locator("#workbook-note")).toContainText("year to 31 October 2026");
});

test("a workbook with the entries of another year is asked about, and opens for the answer to the day", async ({ page }) => {
  const files = exampleFiles("bst");
  const [name] = Object.keys(files);
  const later = { Admin: { B17: toExcelSerial(2028, 4, 5) } };
  await chooseFiles(page, "bst", { [name]: await applyCellWrites(files[name], later, { refreshFormulaResults: false }) });
  await expect(page.locator("#year-end-dialog")).toContainText("This workbook has a year end of 5 April 2028", { timeout: 60_000 });
  await page.locator("#year-end-answer").fill("31 August 2027");
  await page.locator("#year-end-go").click();
  await expect(page.locator("#year-end-message")).toContainText("so they do not fit a year to 31 August 2027", { timeout: 60_000 });
  await page.locator("#year-end-answer").fill("5 April 2027");
  await page.locator("#year-end-go").click();
  await openView(page, "year");
  await expect(page.locator("#workbook-note")).toContainText("year to 5 April 2027");
});

test("a Company package with a tab renamed is refused by that tab, and many missing tabs are listed behind Details", async ({ page }) => {
  const files = exampleFiles("ltd");
  const renamed = async (name, from, to) => {
    const zip = await JSZip.loadAsync(files[name]);
    const xml = await zip.file("xl/workbook.xml").async("string");
    zip.file("xl/workbook.xml", xml.replace(from, to));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  };
  const message = page.locator("#empty-state-message");
  await chooseFiles(page, "ltd", { ...files, "Sales.xlsx": await renamed("Sales.xlsx", 'name="May"', 'name="May sales"') });
  await expect(message).toContainText('but the sheet "May" is not in Sales.xlsx. If you renamed it, name it "May" again', {
    timeout: 60_000,
  });
  await expect(message).toHaveClass(/upload-error/);
  await expect(page.locator("#empty-state-details details")).toHaveCount(0);

  await chooseFiles(page, "ltd", { ...files, "Purchases.xlsx": await renamed("Purchases.xlsx", /(<sheet [^>]*name=")/g, "$1Old ") });
  await expect(message).toContainText("is not in Purchases.xlsx", { timeout: 60_000 });
  await page.locator("#empty-state-details summary").click();
  await expect(page.locator("#empty-state-details li")).toHaveCount(14);
  await expect(page.locator("#empty-state-details li").last()).toHaveText('Purchases.xlsx, sheet "ClosingCreditors" is missing');
  const box = page.getByRole("region", { name: "Details of the message" });
  expect(await box.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  await box.press("End");
  await expect(page.locator("#empty-state-details li").last()).toBeInViewport();
  const { violations } = await new AxeBuilder({ page }).include("#empty-state-details").analyze();
  expect(violations).toEqual([]);
});

// ── A zip with a workbook of the package twice ──

const RECOVERED = "Purchases(AutoRecovered).xlsx";

async function withSecondCopy() {
  const files = exampleFiles("se");
  const more = await applyCellWrites(files["Purchases.xlsx"], { Jun: { A250: JUNE, B250: "Hill Farm Dairy", F250: "s", G250: 48 } });
  return {
    ...files,
    "Purchases.xlsx": await savedOn(files["Purchases.xlsx"], "2026-05-03"),
    [RECOVERED]: await savedOn(more, "2026-06-11"),
    "Financialaccounts.xlsx": await linkedToCopy(files["Financialaccounts.xlsx"], "Purchases.xlsx", RECOVERED),
    "Mileage plan.xlsx": Buffer.from("a list of journeys"),
  };
}

for (const width of [1440, 390, 320]) {
  test(`a zip with two copies of a workbook asks which one is right, and reads that one, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await chooseFiles(page, "se", await withSecondCopy());
    const dialog = page.locator("#second-copy-dialog");
    await expect(dialog).toContainText("This zip has two copies of Purchases.xlsx. Which one is right?", { timeout: 60_000 });
    await expect(dialog.locator("label")).toHaveText([
      /^"Purchases\.xlsx", last saved 3 May 2026, \d+ entries that come to £[\d,.]+$/,
      /^"Purchases\(AutoRecovered\)\.xlsx", last saved 11 June 2026, \d+ entries that come to £[\d,.]+, the accounts read every figure from it$/,
    ]);
    await expect(dialog.locator("input:checked")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Read this one" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Choose one of the copies.");
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const { violations } = await new AxeBuilder({ page }).include("#second-copy-dialog").analyze();
    expect(violations).toEqual([]);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `second-copy-${width}.png`) });

    await dialog.getByLabel(RECOVERED).check();
    await dialog.getByRole("button", { name: "Read this one" }).click();
    await expect(page.locator("#workbook-note")).toContainText('Not read: "Mileage plan.xlsx", because it is no file of the package.', {
      timeout: 60_000,
    });
    const bought = await page.evaluate(
      () => window.DIYA_GL_SNAPSHOT.lines.filter((line) => line.detailComment === "Hill Farm Dairy").length,
    );
    expect(bought).toBe(1);
  });
}

test("a zip with two copies of a workbook stays closed when the person leaves the question", async ({ page }) => {
  await chooseFiles(page, "se", await withSecondCopy());
  await page.locator("#second-copy-cancel").click({ timeout: 60_000 });
  await expect(page.locator("#empty-state-message")).toHaveText(
    "package.zip is not open, because you chose none of them. Open it again to choose one.",
  );
});

// A question or a refusal about the files of a package, at the width of a desk and of a phone.
const COPY_MESSAGES = {
  "two whole packages": {
    files: async (package_) => ({
      ...Object.fromEntries(Object.entries(package_).map(([name, bytes]) => [`2025/${name}`, bytes])),
      ...Object.fromEntries(Object.entries(package_).map(([name, bytes]) => [`2026/${name}`, bytes])),
      "2026/Purchases.xlsx": await savedOn(package_["Purchases.xlsx"], "2026-06-11"),
    }),
    question: "This zip has two packages, each in a folder. Which one is right?",
    choices: [/^"2025\/", last saved .*, 702 entries that come to £[\d,.]+$/, /^"2026\/"/],
  },
  "months from each copy": {
    files: async (package_) => ({
      ...package_,
      [RECOVERED]: await savedOn(package_["Purchases.xlsx"], "2026-06-11"),
      "Financialaccounts.xlsx": await readFromBoth(package_["Financialaccounts.xlsx"], "Purchases.xlsx", RECOVERED, ["Feb", "Mar"]),
    }),
    question: "and the accounts read some months from each. Put the entries of both in one file, or choose the one to read.",
    choices: [/the accounts read Apr to Jan from it$/, /the accounts read Feb and Mar from it$/],
    after: "because they read part of Purchases.xlsx from another copy of it.",
  },
  "a copy that does not open": {
    files: async (package_) => ({ ...package_, "Purchases (1).xlsx": Buffer.from("not a workbook") }),
    question: "This zip has two copies of Purchases.xlsx. Which one is right?",
    choices: [/^"Purchases\.xlsx"/, /^"Purchases \(1\)\.xlsx", does not open, because it has a password or is damaged$/],
  },
  "a file with another name": {
    files: async (package_) =>
      Object.fromEntries(Object.entries(package_).map(([name, bytes]) => [name === "Payslips.xlsx" ? "Payslips (1).xlsx" : name, bytes])),
    refusal: 'Payslips.xlsx is not in this zip, and "Payslips (1).xlsx" is. Give it the name Payslips.xlsx,',
  },
  "a file that does not open": {
    files: async (package_) => ({ ...package_, "Purchases.xlsx": Buffer.from("not a workbook") }),
    refusal: '"Purchases.xlsx" does not open. It has a password, or it is damaged.',
  },
};

for (const width of [1440, 390]) {
  for (const [name, { files, question, choices, after, refusal }] of Object.entries(COPY_MESSAGES)) {
    test(`${name}: the page says so in its own words, ${width} wide`, async ({ page }) => {
      const shot = async (stage) => {
        if (process.env.SHOTS_TO)
          await page.screenshot({ path: path.join(process.env.SHOTS_TO, `${stage}-${name.replaceAll(" ", "-")}-${width}.png`) });
      };
      await page.setViewportSize({ width, height: 900 });
      await chooseFiles(page, "se", await files(exampleFiles("se")));
      if (refusal) {
        await expect(page.locator("#empty-state-message")).toContainText(refusal, { timeout: 60_000 });
        await shot("refused");
        return;
      }
      const dialog = page.locator("#second-copy-dialog");
      await expect(dialog).toContainText(question, { timeout: 60_000 });
      await expect(dialog.locator("label")).toHaveText(choices);
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await shot("asked");
      await dialog.locator("input").first().check();
      await dialog.getByRole("button", { name: "Read this one" }).click();
      await openView(page, "year");
      await expect(dialog).toHaveCount(0);
      if (after) {
        await expect(page.locator("#agreement-note")).toContainText(after);
        await expect(page.locator("#agreement-note table")).toHaveCount(0);
      }
      await shot("read");
    });
  }
}

// ── Opening balances that do not balance ──

const openingNote = (page) => page.locator("#opening-difference-note");

async function companyOutBy(pounds) {
  const files = exampleFiles("ltd");
  const name = "Financialaccounts.xlsx";
  const { OpenAccounts } = await readXlsxCellValues(files[name], { OpenAccounts: ["E34"] });
  return { ...files, [name]: await applyCellWrites(files[name], { OpenAccounts: { E34: OpenAccounts.E34 - pounds } }) };
}

for (const width of [1440, 390, 320]) {
  test(`opening balances 30p out are said, and one press puts them in retained earnings, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openPackage(page, "ltd", await companyOutBy(0.3));
    await openView(page, "year");
    await expect(openingNote(page)).toContainText(
      /Your opening balances are 30p out: assets less debts come to £[\d,]+\.\d\d, share capital and reserves to £[\d,]+\.\d\d\. Assets less debts are the larger side\. Your workbook shows the same\./,
    );
    expect(await page.evaluate(() => document.querySelector("#view-root").firstElementChild.id)).toBe("opening-difference-note");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const { violations } = await new AxeBuilder({ page }).include("#opening-difference-note").analyze();
    expect(violations).toEqual([]);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `opening-30p-${width}.png`) });

    const reserves = () =>
      page.evaluate(() => window.DIYA_GL_SNAPSHOT.lines.find((line) => line.accountMainID === "retained-earnings").amount);
    const before = await reserves();
    await page.getByRole("button", { name: "Put 30p in retained earnings" }).click();
    await expect(openingNote(page)).toHaveCount(0);
    expect(await reserves()).toBeCloseTo(before + 0.3, 2);
    const event = await page.evaluate(() => window.DIYA_GL_SNAPSHOT.book["diya-gl:history"].at(-1));
    expect(event.reason).toBe("The opening balances were 30p out");
    await page.locator("#undo-btn").click();
    await expect(openingNote(page)).toBeVisible();
  });
}

test("where the reserves are the larger side, the button, its message and the undo say that the difference comes off them", async ({
  page,
}) => {
  await openPackage(page, "ltd", await companyOutBy(-0.09));
  await openView(page, "year");
  const reserves = () =>
    page.evaluate(() => window.DIYA_GL_SNAPSHOT.lines.find((line) => line.accountMainID === "retained-earnings").amount);
  const before = await reserves();
  await page.getByRole("button", { name: "Take 9p off retained earnings" }).click();
  await expect(page.locator("#toast")).toContainText("Take 9p off retained earnings. Your opening balances balance.");
  expect(await reserves()).toBeCloseTo(before - 0.09, 2);
  await page.locator("#undo-btn").click();
  await expect(page.locator("#toast")).toContainText("Undid: take 9p off retained earnings");
  await expect(openingNote(page)).toBeVisible();
});

test("a difference that divides by 9p says to look for two digits turned round before its button, and one that does not says nothing of it", async ({
  page,
}) => {
  await openPackage(page, "ltd", await companyOutBy(-0.09));
  await openView(page, "year");
  await expect(openingNote(page)).toContainText(
    /9p out: .* Your workbook shows the same\. A difference that divides by 9p often comes from two digits turned round, such as 54 typed for 45\. Look for that first\.\s*Correct the opening balances/,
  );
  await page.getByRole("button", { name: "Correct the opening balances" }).click();
  await expect(page.locator("#opening-totals")).toContainText("They are £0.09 apart.");
  await page.locator("#opening-cancel").click();

  await openPackage(page, "ltd", await companyOutBy(0.3));
  await openView(page, "year");
  await expect(openingNote(page)).toContainText("30p out");
  await expect(openingNote(page)).not.toContainText("two digits");
});

test("with two balances wrong, the form takes one correction and says what is still out, then the other", async ({ page }) => {
  const files = exampleFiles("ltd");
  const name = "Financialaccounts.xlsx";
  const { OpenAccounts: typed } = await readXlsxCellValues(files[name], { OpenAccounts: ["E16", "E20"] });
  const wrong = { E16: typed.E16 + 450, E20: typed.E20 + 20 };
  await openPackage(page, "ltd", { ...files, [name]: await applyCellWrites(files[name], { OpenAccounts: wrong }) });
  await openView(page, "year");
  await expect(openingNote(page)).toContainText("Your opening balances are £430.00 out");

  const correct = async (box, amount) => {
    await page.getByRole("button", { name: "Correct the opening balances" }).click();
    await expect(page.locator("#opening-was-out")).toContainText("You can correct one balance and save it");
    await page.locator(box).fill(String(amount));
    await page.locator("#opening-reason").fill("Typed wrong");
    await page.locator("#opening-save").click();
  };
  await correct("#opening-tradeDebtors", typed.E16);
  await expect(page.locator("#toast")).toContainText("Changed the opening balances. They are still £20.00 out.", { timeout: 30_000 });
  await expect(openingNote(page)).toContainText("Your opening balances are £20.00 out");
  await expect(openingNote(page)).not.toContainText("Your workbook shows the same");
  await correct("#opening-tradeCreditors", typed.E20);
  await expect(page.locator("#toast")).toHaveText(/Changed the opening balances\.(?! They)/, { timeout: 30_000 });
  await expect(openingNote(page)).toHaveCount(0);
});

test("a larger difference leads to the opening balances form, and stays said in the saved book", async ({ page }) => {
  await openPackage(page, "ltd", await companyOutBy(1250));
  await openView(page, "year");
  await expect(openingNote(page)).toContainText("Your opening balances are £1,250.00 out");
  await page.getByRole("button", { name: "Correct the opening balances" }).click();
  await expect(page.locator("#opening-totals")).toContainText("They are £1,250.00 apart.");
  await page.locator("#opening-cancel").click();
  await expect(openingNote(page)).toBeVisible();
  if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, "opening-1250.png") });

  const { book, lines } = await page.evaluate(() => {
    const { book, lines } = window.DIYA_GL_SNAPSHOT;
    return JSON.parse(JSON.stringify({ book, lines }));
  });
  await openOnSite(page, "ltd", "book.json", Buffer.from(writeBookJson(book, lines)));
  await expect(openingNote(page)).toContainText("Your opening balances are £1,250.00 out");
  await expect(openingNote(page)).not.toContainText("Your workbook");
});

test("a file that is none of ours is refused with what the page reads", async ({ page }) => {
  await chooseFiles(page, "ltd", { "budget.xlsx": Buffer.from("a list of names") });
  await expect(page.locator("#empty-state-message")).toHaveText(/^This is not one of our spreadsheets\. We read our Basic Sole Trader, /);
  const [bytes] = Object.values(exampleFiles("bst"));
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("xl/workbook.xml").async("string");
  zip.file("xl/workbook.xml", xml.replace(/(<sheet [^>]*name=")/g, "$1My "));
  await chooseFiles(page, "ltd", { "budget.xlsx": await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) });
  await expect(page.locator("#empty-state-message")).toHaveText(/^This is not one of our spreadsheets\./, { timeout: 60_000 });
});

test("a workbook whose rows are all read has no note of rows left out", async ({ page }) => {
  await openPackage(page, "bst", exampleFiles("bst"));
  await expect(leftOutNote(page)).toHaveCount(0);
});

for (const width of [1440, 390, 320]) {
  test(`a cost typed over in the workbook's accounts is reported at the top of the page, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openPackage(page, "bst", await withCostTypedOver("bst"));
    await openView(page, "year");
    const note = agreementNote(page);
    await expect(note).toContainText(
      "Your workbook shows a profit of £263,386.00. We work it out as a profit of £264,651.00. 2 other figures differ too.",
    );
    await expect(note).toContainText(
      "This book uses the figures worked out from the entries. Look for an amount typed over a formula in the accounts, or a row that was left out.",
    );
    await expect(note.locator("thead th")).toHaveText(["In your workbook", "Worked out here"]);
    await expect(agreementRows(page)).toHaveCount(6);
    await expect(agreementRows(page).filter({ hasText: ": differs" })).toHaveText([
      /^Expenses: differs\s*Profit & Loss Acc!C22\s*£127,254\.00\s*£125,989\.00$/,
      /^Profit before tax: differs\s*Profit & Loss Acc!C24\s*£263,386\.00\s*£264,651\.00$/,
      /^Income tax and National Insurance: differs\s*Income Tax!E18\s*£92,921\.02\s*£93,515\.57$/,
    ]);
    await expectHeadingOverFigures(note.locator("table"));
    expect(await page.evaluate(() => document.querySelector("#view-root").firstElementChild.id)).toBe("agreement-note");
    expect(await note.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const { violations } = await new AxeBuilder({ page }).include("#agreement-note").analyze();
    expect(violations).toEqual([]);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `typed-over-${width}.png`), fullPage: true });
  });
}

// ── The formulas typed over in an opened workbook ──

const typedOverNote = (page) => page.locator("#typed-over-note");

// The heading of the last column ends where its figures end, on one line.
async function expectHeadingOverFigures(table) {
  const rightOfText = (cell) =>
    cell.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return { right: range.getBoundingClientRect().right, lines: range.getClientRects().length };
    });
  const heading = await rightOfText(table.locator("thead th").last());
  const figure = await rightOfText(table.locator("tbody td").last());
  expect(Math.abs(heading.right - figure.right)).toBeLessThan(1);
  expect(heading.lines).toBe(1);
}

const WHERE_TYPED = {
  bst: "Profit & Loss Acc, cell C15",
  taxi: "Profit & Loss Acc, cell B16",
  se: "Financialaccounts.xlsx, Profit & Loss Account, cell B25",
  ltd: "Financialaccounts.xlsx, PubP&L, cell E33",
};

for (const product of ["bst", "taxi", "se", "ltd"]) {
  test(`the ${product} page names the cell of a formula that is typed over, until the note is closed`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await openPackage(page, product, await withCostTypedOver(product));
    await openView(page, "year");
    const note = typedOverNote(page);
    await expect(note).toContainText("1 formula in your workbook has something typed over it.", { timeout: 60_000 });
    await note.locator("summary").click();
    await expect(note.locator("tbody")).toHaveCount(1);
    await expect(note.locator("tbody td")).toHaveText([WHERE_TYPED[product], "9,000"]);
    await expectHeadingOverFigures(note.locator("table"));
    await page.locator("#typed-over-note-close").focus();
    await page.keyboard.press("Shift+Tab");
    await expect(note.locator("summary")).toBeFocused();
    const ring = (control) => control.evaluate((node) => getComputedStyle(node).boxShadow);
    const ofSummary = await ring(note.locator("summary"));
    await page.keyboard.press("Tab");
    expect(ofSummary).not.toBe("none");
    expect(ofSummary).toBe(await ring(page.locator("#typed-over-note-close")));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include("#typed-over-note").analyze()).violations).toEqual([]);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `typed-over-cell-${product}-320.png`) });
    await openView(page, "business-details");
    await openView(page, "year");
    await expect(note).toBeVisible();
    await page.locator("#typed-over-note-close").click();
    await expect(note).toHaveCount(0);
  });
}

test("a formula that is cleared is named as gone, by the tab that the person sees", async ({ page }) => {
  const files = await anyYearPackage(OCTOBER);
  const cleared = await applyCellWrites(files["Sales.xlsx"], { "Month 02": { F1: 5 } }, { refreshFormulaResults: false });
  const zip = await JSZip.loadAsync(files["Purchases.xlsx"]);
  for (const name of Object.keys(zip.files).filter((entry) => /^xl\/worksheets\/sheet2\.xml$/.test(entry))) {
    zip.file(name, (await zip.file(name).async("string")).replace(/(<c r="F1"[^>]*>)[\s\S]*?<\/c>/, "$1</c>"));
  }
  await openPackage(page, "ltd", { ...files, "Sales.xlsx": cleared, "Purchases.xlsx": await zip.generateAsync({ type: "nodebuffer" }) });
  await openView(page, "year");
  const note = typedOverNote(page);
  await expect(note).toContainText("has something typed over it. 1 formula in your workbook is gone, and the cell is empty.", {
    timeout: 60_000,
  });
  await note.locator("summary").click();
  await expect(note).toContainText("Sales.xlsx, Month 02, cell F1");
  await expect(note).toContainText("Purchases.xlsx, Month 01, cell F1");
  await expect(note).toContainText("Nothing");
});

test("a workbook with each formula in its place has no note of formulas", async ({ page }) => {
  await openPackage(page, "bst", exampleFiles("bst"));
  await expect.poll(() => page.evaluate(() => window.DIYA_GL_SNAPSHOT.findTypedOver())).toBeNull();
  await expect(typedOverNote(page)).toHaveCount(0);
});

test.describe("with no service worker between the page and the site", () => {
  test.use({ serviceWorkers: "block" });

  test("a template that does not load is said in place of the formulas", async ({ page }) => {
    await page.route("**/bst-excel.xlsx", (route) => route.fulfill({ status: 503, body: "" }));
    await openPackage(page, "bst", exampleFiles("bst"));
    await openView(page, "year");
    await expect(typedOverNote(page)).toContainText("This page could not check the formulas of your workbook.");
  });
});

// ── The Add button of a phone ──

// What lies over or under a button that floats: words and controls that share its place on the screen.
const sharesItsPlace = (page) =>
  page.evaluate(() => {
    const button = document.querySelector("[data-open-add]");
    const place = button.getBoundingClientRect();
    const meets = (box) =>
      box.right > place.left + 1 && box.left < place.right - 1 && box.bottom > place.top + 1 && box.top < place.bottom - 1;
    const bars = ".topbar, header, .tab-strip, nav, .year-summary-sticky, .sheet-tabs, #toast, .year-sticky";
    const words = document.createTreeWalker(document.querySelector("#app, main, body"), NodeFilter.SHOW_TEXT);
    const met = [];
    while (words.nextNode()) {
      const node = words.currentNode;
      if (!node.textContent.trim() || button.contains(node) || node.parentElement.closest(bars)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (node.parentElement.checkVisibility() && [...range.getClientRects()].some(meets)) met.push(node.textContent.trim());
    }
    for (const control of document.querySelectorAll("button, input, select, a, summary")) {
      if (control !== button && !control.closest(bars) && control.checkVisibility() && meets(control.getBoundingClientRect()))
        met.push(control.outerHTML.slice(0, 80));
    }
    return met;
  });

for (const width of [390, 320]) {
  test(`the Add button covers no words and no control at any place of the scroll, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openPackage(page, "se", await withCostTypedOver("se"));
    await openView(page, "year");
    await expect(page.getByRole("button", { name: "Add a line" })).toBeVisible();
    await expect(typedOverNote(page)).toBeVisible({ timeout: 60_000 });
    // The second height is what an open keyboard leaves of the screen.
    for (const height of [800, 420]) {
      await page.setViewportSize({ width, height });
      const end = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let top = 0; top < end; top += Math.round(height / 3)) {
        await page.evaluate((to) => window.scrollTo(0, to), top);
        expect(await sharesItsPlace(page), `scrolled to ${top} of ${end}, ${height} high`).toEqual([]);
      }
    }
    if (process.env.SHOTS_TO) {
      await page.setViewportSize({ width, height: 800 });
      await page
        .locator("[data-open-add]")
        .evaluate((button) => window.scrollTo(0, button.getBoundingClientRect().top + window.scrollY - 400));
      await page.screenshot({ path: path.join(process.env.SHOTS_TO, `add-a-line-${width}.png`) });
    }
    await page.getByRole("button", { name: "Add a line" }).click();
    await expect(page.getByRole("dialog", { name: "Add a line" })).toBeVisible();
  });
}

test("an older Company package that adds tax to its bank interest says so, and what to type", async ({ page }) => {
  await openPackage(page, "ltd", await withInterestAnswer({ older: true, answer: "" }));
  await expect(agreementNote(page)).toContainText(
    "The workbook added £64.51 of tax to the bank interest, in TrialBalance!EH58 of Financialaccounts.xlsx, because OpenAccounts!P8 is not marked X.",
  );
  await expect(agreementNote(page)).toContainText("so type X in OpenAccounts!P8 and save the workbook. Then the two agree.");
  await expect(agreementNote(page)).not.toContainText("typed over a formula");
  await expect(agreementRows(page).filter({ hasText: "Profit before tax: differs" })).toHaveCount(1);
});

test("a figure of the accounts that shows an error is named, and does not agree", async ({ page }) => {
  await openPackage(page, "bst", await withErrorIn("bst", "Income Tax", "E18"));
  await expect(agreementNote(page)).toContainText(
    "The workbook shows an error in Income Tax!E18 (#DIV/0!). This book uses the figures worked out from the entries. For the error, look for words typed",
  );
  await expect(agreementNote(page)).not.toContainText("agree with");
  await expect(agreementRows(page).filter({ hasText: ": error" })).toHaveText([
    /^Income tax and National Insurance: error\s*Income Tax!E18\s*#DIV\/0!\s*£93,515\.57$/,
  ]);
});

test("the comparison goes with an edit, comes back with undo, and stays closed once it is closed", async ({ page }) => {
  await openPackage(page, "bst", await withCostTypedOver("bst"));
  await expect(agreementNote(page)).toBeVisible();
  await type(page, "2026-12-31", "Changed Final date of trading.");
  await expect(agreementNote(page)).toHaveCount(0);
  await page.locator("#undo-btn").click();
  await expect(agreementNote(page)).toBeVisible();
  await page.getByRole("button", { name: "Close the comparison" }).click();
  await expect(agreementNote(page)).toHaveCount(0);
  await openView(page, "year");
  await expect(agreementNote(page)).toHaveCount(0);
});

for (const [product, count] of [
  ["bst", 6],
  ["taxi", 5],
  ["se", 5],
  ["ltd", 6],
]) {
  test(`the ${product} example shows the two figures side by side and they agree`, async ({ page }) => {
    await openPackage(page, product, exampleFiles(product));
    await expect(agreementNote(page)).toContainText(
      "The accounts in the workbook agree with the figures that DIYA-GL works out from its entries.",
    );
    await expect(agreementNote(page).locator("table")).toBeHidden();
    await agreementNote(page).locator("summary").click();
    await expect(agreementRows(page)).toHaveCount(count);
    for (const row of await agreementRows(page).all()) {
      const [workbook, ours] = await row.locator("td").allInnerTexts();
      expect(workbook).toMatch(/^-?£[\d,]+\.\d\d$/);
      expect(ours).toBe(workbook);
    }
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `agrees-${product}.png`) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openView(page, "year");
    await agreementNote(page).locator("summary").click();
    const [note, close] = [await agreementNote(page).boundingBox(), await page.locator("#agreement-note-close").boundingBox()];
    expect(close.y - note.y).toBeLessThan(20);
  });
}

test("a Company package saved before its accounts file was opened again says so", async ({ page }) => {
  await openPackage(page, "ltd", await withSaleChangedLater("ltd"));
  await expect(agreementNote(page)).toContainText("the workbook was not worked out since the last change");
  await expect(agreementNote(page)).toContainText("Open all the files together in your spreadsheet program");
  await expect(agreementNote(page).locator("table")).toHaveCount(0);
  if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, "accounts-file-behind.png"), fullPage: true });
});

test("a book that is no workbook has no comparison", async ({ page }) => {
  const { book, lines } = bookWithSales("bst");
  await openOnSite(page, "bst", "book.json", Buffer.from(writeBookJson(book, lines)));
  await expect(agreementNote(page)).toHaveCount(0);
});
