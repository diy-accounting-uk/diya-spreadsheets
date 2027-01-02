// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// anchor-cells.test.js — an anchor is a heading that the template prints
// whatever a person enters. A heading that a formula works out can be another
// text in a good file, which is then refused as not ours, so no anchor cell of
// any template holds a formula.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import JSZip from "jszip";
import { BST_ANCHORS } from "../lib/anchors/bst.js";
import { ltdAnchors } from "../lib/anchors/ltd.js";
import { SE_ANCHORS } from "../lib/anchors/se.js";
import { TAXI_ANCHORS } from "../lib/anchors/taxi.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { saveWorkbook } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "../lib/xlsx-parts.js";

const TEMPLATES = resolve(process.cwd(), "app", "templates");
// The Company templates have the month tabs of a year that ends in March.
const MARCH = 3;
const TABLES = { bst: BST_ANCHORS, taxi: TAXI_ANCHORS, se: SE_ANCHORS, ltd: ltdAnchors(MARCH) };

const cellOf = (xml, cellRef) => xml.match(new RegExp(`<c r="${cellRef}"[^>]*?(?:/>|>(?:(?!</c>).)*</c>)`, "s"))?.[0] ?? "";

describe.each(Object.keys(TABLES))("the anchors of the %s template", (product) => {
  const directory = resolve(TEMPLATES, product);
  const workbooks = Object.entries(TABLES[product]).map(([file, { headers = [] }]) => [
    file === "*" ? readdirSync(directory).find((name) => name.endsWith(".xlsx")) : file,
    headers,
  ]);

  it.each(workbooks)("are printed text in %s", async (file, headers) => {
    const zip = await JSZip.loadAsync(readFileSync(resolve(directory, file)));
    const sheets = await buildSheetMap(zip);
    const strings = await loadSharedStrings(zip);
    expect(headers.length).toBeGreaterThan(0);
    for (const { sheet, cell, label, wordings = [label] } of headers) {
      const xml = await zip.file(sheets.get(sheet)).async("string");
      expect(wordings, `${sheet} ${cell}`).toContain(String(readCellValue(xml, cell, strings)).trim());
      expect(cellOf(xml, cell), `${sheet} ${cell}`).not.toMatch(/<f[\s>/]/);
    }
  });
});

describe("a Basic Sole Trader workbook with a purchase that its sheet asks about", () => {
  const DAYS = { Apr: 45757, May: 45787 };

  it.each([
    ["Apr", "no letter", {}],
    ["Apr", "an unknown letter", { E: "q" }],
    ["Apr", "a date in words", { E: "o", A: "next week" }],
    ["May", "no letter", {}],
  ])(
    "opens with one in %s that has %s, and names its row",
    async (month, _, typed) => {
      const book = buildNewBook({ product: "bst", businessName: "Example Trader", yearEnd: "2026-04-05" });
      const sale = {
        entryNumber: "S-1",
        sourceJournalID: "sales",
        postingDate: "2025-05-15",
        accountMainID: "sales-product-a",
        amount: 500,
        documentType: "invoice",
        detailComment: "Example Buyer",
      };
      const { workbook, filename } = await saveWorkbook(book, [sale]);
      const sheet = `Purchases${month}`;
      const columns = { A: DAYS[month], B: "Example Seller", G: 12, ...typed };
      const row = 8;
      const cells = Object.fromEntries(Object.entries(columns).map(([column, value]) => [`${column}${row}`, value]));
      const changed = await applyCellWrites(workbook, { [sheet]: cells }, { refreshFormulaResults: true });
      const zip = await JSZip.loadAsync(changed);
      const path = (await buildSheetMap(zip)).get(sheet);
      const xml = await zip.file(path).async("string");
      // What Excel prints in place of "Supplier" while a row has no letter of ours.
      const asked = xml.replace(
        /<c r="B2"([^>]*?)(?: t="[^"]*")?([^>]*)>(<f[\s\S]*?<\/f>)<v>[\s\S]*?<\/v><\/c>/,
        '<c r="B2"$1$2 t="str">$3<v>COMPLETE EXPENSE ANALYSIS by inserting expense letter in col E</v></c>',
      );
      expect(asked).toContain("<v>COMPLETE EXPENSE ANALYSIS");
      zip.file(path, asked);

      const read = await readBookSource(await zip.generateAsync({ type: "nodebuffer" }), filename, { products: PRODUCTS });
      expect(read.leftOut.map((left) => [left.sheet, left.row, left.amount])).toEqual([[sheet, row, 12]]);
    },
    60000,
  );
});
