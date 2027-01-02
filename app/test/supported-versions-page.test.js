// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// supported-versions-page.test.js — the page that says which packages and books
// DIYA-GL opens: it is the one that the list gives, each row agrees with the
// reader, and the days of the book formats are those of the releases.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { HELP_PRODUCTS, OPENS_PAGE, OPENS_QUESTION, helpPageEntries } from "../lib/help-page.js";
import { packageRows, supportedVersionsPage } from "../lib/supported-versions-page.js";
import { SUPPORTED_BOOK_FORMATS, SUPPORTED_WORKBOOK_LAYOUTS, dateInWords, layoutOfFileNames } from "../lib/workbook-layouts.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUBLIC_DIR = resolve(ROOT, "web", "spreadsheets.diyaccounting.co.uk", "public");
const read = (path) => readFileSync(resolve(PUBLIC_DIR, path), "utf8");
const published = read(`guides/${OPENS_PAGE}`);
const rows = packageRows(SUPPORTED_WORKBOOK_LAYOUTS);

describe("the page of what DIYA-GL opens", () => {
  it("is the one that the list gives (npm run build:supported-versions-page writes it)", () => {
    expect(published).toBe(supportedVersionsPage());
  });

  it("changes with a book format and with the last year of an older package", () => {
    const changed = (bookFormats, workbookLayouts) => supportedVersionsPage({ bookFormats, workbookLayouts });
    const laterBook = { format: "diya-gl/99", schema: "v99", writtenFrom: "2030-01-31", reads: false };
    expect(changed([...SUPPORTED_BOOK_FORMATS, laterBook], SUPPORTED_WORKBOOK_LAYOUTS)).toContain(
      '<th scope="row">diya-gl/99</th><td>31 January 2030</td><td>Not yet</td>',
    );
    const shorter = SUPPORTED_WORKBOOK_LAYOUTS.map((layout) =>
      layout.id === "bst-years" ? { ...layout, yearEnds: ["2012-04-05", "2020-04-05"] } : layout,
    );
    expect(changed(SUPPORTED_BOOK_FORMATS, shorter)).toContain(
      '<th scope="row">Basic Sole Trader</th><td>5 April 2021 or later</td><td>5 April 2020 or earlier</td>',
    );
  });

  it("has a row for each product that has a layout in the list", () => {
    expect(rows.map(({ product }) => product).sort()).toEqual(
      [...new Set(SUPPORTED_WORKBOOK_LAYOUTS.map(({ product }) => product))].sort(),
    );
    expect(
      Object.fromEntries(rows.map(({ product, lastOlderYearEnd, firstYearEnd }) => [product, [lastOlderYearEnd, firstYearEnd]])),
    ).toEqual({
      bst: ["2024-04-05", "2025-04-05"],
      se: ["2024-04-05", "2025-04-05"],
      ltd: ["2024-03-31", "2024-04-30"],
      taxi: ["2024-04-05", "2025-04-05"],
    });
  });

  it("names an older Self Employed package by a file name that the reader knows as one", () => {
    const [file] = rows.find(({ product }) => product === "se").olderSign.match(/\S+\.xlsx$/);
    expect(layoutOfFileNames([file])).toMatchObject({ layout: { id: "se-years", reads: false }, yearEnd: "2024-04-05" });
  });

  it("names the month tab of the last older year of each other product", () => {
    const sign = Object.fromEntries(rows.map(({ product, olderSign }) => [product, olderSign.split(" ").pop()]));
    expect(sign).toMatchObject({ bst: "SalesApr23", taxi: "SalesApr23", ltd: "Apr23" });
  });

  it("shows no id of a layout", () => {
    for (const { id } of SUPPORTED_WORKBOOK_LAYOUTS) expect(published).not.toContain(id);
  });

  it("is refused for a product with no package that opens", () => {
    const older = SUPPORTED_WORKBOOK_LAYOUTS.map((layout) => ({ ...layout, reads: false }));
    expect(() => packageRows(older)).toThrow('The list has no layout of the product "bst" that is read');
  });
});

describe("the days of the book formats", () => {
  const { releases } = JSON.parse(readFileSync(resolve(ROOT, "app", "data", "releases.json"), "utf8"));

  it.each(SUPPORTED_BOOK_FORMATS)("$format is written from the day of the first release that writes it", ({ format, writtenFrom }) => {
    expect(writtenFrom).toBe(releases.find(({ formatVersion }) => formatVersion === format).date);
    expect(published).toContain(`<th scope="row">${format}</th><td>${dateInWords(writtenFrom)}</td>`);
  });
});

describe("the ways to the page", () => {
  it("is a link on the help page and on the download page", () => {
    expect(read("guides/index.html")).toContain(`<a href="${OPENS_PAGE}">${OPENS_QUESTION}</a>`);
    expect(read("download.html")).toContain(`<a href="guides/${OPENS_PAGE}">${OPENS_QUESTION}</a>`);
  });

  it("is an entry of the site's search", () => {
    const manuals = HELP_PRODUCTS.map((info) => ({ info }));
    expect(helpPageEntries(manuals)).toContainEqual(expect.objectContaining({ title: OPENS_QUESTION, url: `guides/${OPENS_PAGE}` }));
  });
});
