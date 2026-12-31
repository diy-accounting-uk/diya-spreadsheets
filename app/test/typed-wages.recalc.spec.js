// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// typed-wages.recalc.spec.js — the profit of a book read from a package equals
// the profit that LibreOffice works out in the package itself, with payslips,
// with wages typed in the accounts workbook, and with both in different months.
// The book saved as a package again gives the same profit there too.

import { describe, it, expect } from "vitest";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";
import JSZip from "jszip";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { HUB_WORKBOOK, recalculateSet, sheetCells } from "../lib/workbook-recalc.js";
import { pageOf } from "./helpers/recalculated-book.js";
import { FIXTURE_BOOKS, RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";
import { rewrittenWorkbook, withCell } from "./helpers/older-packages.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "target", "workbook-recalc");

const everyMonth = (firstRow, figures) =>
  Object.fromEntries(
    Array.from({ length: 12 }, (_, index) =>
      Object.entries(figures).map(([column, figure]) => [`${column}${firstRow + index}`, figure + index]),
    ).flat(),
  );

const CASES = [
  {
    product: "ltd",
    wagesSheet: "WagesInterface",
    profitSheet: "MnthP&L",
    cells: { "employees' wages": "B18", "directors' wages": "B19", "employer's National Insurance": "B20", "profit": "B45" },
    differentMonths: {
      ...{ C4: 3000, D4: 400, E4: 150, F4: 50, H4: 200, C17: 1000, D17: 0, E17: 0, F17: 0, H17: 10 },
      ...{ C19: 2500, H19: 80 },
      ...{ C12: 1800 },
    },
    typedAlone: {
      ...everyMonth(4, { C: 2100, D: 210, E: 90, F: 25, H: 130 }),
      ...everyMonth(17, { C: 1048, D: 0, E: 0, F: 0, H: 7 }),
    },
  },
  {
    product: "se",
    wagesSheet: "Wagesinterface",
    profitSheet: "Profit & Loss Account",
    cells: { "wages": "B21", "net profit": "B39" },
    differentMonths: { C4: 3000, D4: 400, E4: 150, F4: 50, H4: 200, C9: 1800, H15: 77 },
    typedAlone: everyMonth(4, { C: 2100, D: 210, E: 90, F: 25, H: 130 }),
  },
];

const withFigures = (cells) => (xml) => Object.entries(cells).reduce((sheet, [cellRef, value]) => withCell(cellRef, { value })(sheet), xml);

const workbooksOf = async (book, lines) => {
  const { files } = await saveWorkbookFiles(book, lines);
  return Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes]));
};

async function readFrom(workbooks) {
  const zip = new JSZip();
  for (const [name, bytes] of Object.entries(workbooks)) zip.file(name, bytes);
  return readBookSource(await zip.generateAsync({ type: "uint8array" }), "package.zip", { products: PRODUCTS });
}

for (const { product, wagesSheet, profitSheet, cells, differentMonths, typedAlone } of CASES) {
  describe.runIf(RUN_PRODUCTS.includes(product))(`the profit of a ${product} book against its package`, () => {
    const figuresOf = (valueOf) =>
      Object.fromEntries(Object.entries(cells).map(([name, cell]) => [name, Math.round((valueOf(cell) || 0) * 100) / 100]));
    const inWorkbook = async (workbooks, name) => {
      const dir = join(OUT, product, "typed-wages", name);
      rmSync(dir, { recursive: true, force: true });
      const recalculated = await recalculateSet(workbooks, dir);
      const hub = await sheetCells(recalculated[HUB_WORKBOOK]);
      return figuresOf((cell) => hub.get(`${profitSheet}!${cell}`)?.value);
    };
    const onPage = async (source) => {
      const page = await pageOf(source);
      return figuresOf((cell) => page.cells[profitSheet][cell]);
    };

    it.each([
      ["payslips", true, {}],
      ["typed wages", false, typedAlone],
      ["payslips and typed wages in different months", true, differentMonths],
    ])(
      "is the same with %s",
      async (name, paysOnPayslips, typed) => {
        const { book, lines } = loadDiyaGlData(join(ROOT, FIXTURE_BOOKS[product]));
        const workbooks = paysOnPayslips
          ? await workbooksOf(book, lines)
          : await workbooksOf(
              { ...book, employees: [] },
              lines.filter((line) => line.sourceJournalID !== "payroll"),
            );
        workbooks[HUB_WORKBOOK] = await rewrittenWorkbook(workbooks[HUB_WORKBOOK], { sheets: { [wagesSheet]: withFigures(typed) } });

        const expected = await inWorkbook(workbooks, name.replaceAll(" ", "-"));
        expect(Object.values(expected).every((figure) => figure !== 0)).toBe(true);

        const source = await readFrom(workbooks);
        expect(await onPage(source)).toEqual(expected);

        const savedAgain = await inWorkbook(await workbooksOf(source.book, source.lines), `${name.replaceAll(" ", "-")}-again`);
        expect(savedAgain).toEqual(expected);
      },
      900000,
    );
  });
}
