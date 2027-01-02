// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payslip-tax-refund.test.js — payslips that give tax back, in a month where
// the refunds are more than the tax of every other payslip. Each package takes
// the refund in the cell that holds the tax, and LibreOffice works out the
// same totals from it as the page does. The package reads back with the
// refund on the same payslip.
//
// Requires: LibreOffice installed (brew install --cask libreoffice).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";

import { runBookChecks } from "../lib/book-checks.js";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { derivePayrollNetAndAmount } from "../lib/diya-gl-edits.js";
import { readBookSource, writeBookJson } from "../lib/diya-gl-interchange.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { validateLines } from "../lib/diya-gl-schema.js";
import { TOOLS, createSession, loadIntoSession } from "../lib/mcp/diya-gl-tools.js";
import { payeByTaxMonth } from "../lib/paye-report.js";
import { savePackageZip } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { HUB_WORKBOOK, sheetCells } from "../lib/workbook-recalc.js";
import { FIXTURE_BOOKS } from "./helpers/workbook-recalc-books.js";
import { differences, failing, pageOf, workbookOf } from "./helpers/recalculated-book.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TAX = "diya-gl:incomeTax";
const TIMEOUT = 600000;

const pence = (figure) => Math.round(figure * 100) / 100;
const total = (lines, field) => pence(lines.reduce((sum, line) => sum + (line[field] ?? 0), 0));
const payslipsOf = (lines, month) => lines.filter((line) => line.sourceJournalID === "payroll" && line.postingDate.startsWith(month));

/** June's first payslip with pay and a refund, and its second, where there is one, with a refund and no pay. */
function withRefunds(product) {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, FIXTURE_BOOKS[product]));
  const [first, second] = payslipsOf(lines, "2025-06");
  const repaid = new Map([[first.entryNumber, { [TAX]: -2345.67 }]]);
  if (second) repaid.set(second.entryNumber, { [TAX]: -410.5, "diya-gl:grossPay": 0, "diya-gl:employeeNI": 0, "diya-gl:employerNI": 0 });
  return {
    book,
    lines: lines.map((line) => {
      const change = repaid.get(line.entryNumber);
      return change ? { ...line, ...derivePayrollNetAndAmount({ ...line, ...change }) } : line;
    }),
  };
}

// June's rows of the sheet that adds up the wages, one a block.
const WAGES_ROWS = { ltd: { sheet: "WagesInterface", rows: [6, 19] }, se: { sheet: "Wagesinterface", rows: [6] } };

describe.each(Object.keys(WAGES_ROWS))("a %s book with a refund of tax on a payslip", (product) => {
  const { book, lines } = withRefunds(product);
  const june = payslipsOf(lines, "2025-06");

  it("is a book with no fault, and is saved and read with the refund", async () => {
    expect(total(june, TAX)).toBeLessThan(0);
    expect(validateLines(lines, book)).toEqual({ valid: true, errors: [], unknown: [] });
    const { lines: again } = await readBookSource(new TextEncoder().encode(writeBookJson(book, lines)), "book.json");
    expect(payslipsOf(again, "2025-06").map((line) => line[TAX])).toEqual(june.map((line) => line[TAX]));
  });

  it("owes HMRC the month's National Insurance and loans less the refund", () => {
    const owed = [TAX, "diya-gl:employeeNI", "diya-gl:employerNI", "diya-gl:class1ANI", "diya-gl:studentLoan"];
    const month = payeByTaxMonth(book, lines).months.find(({ dueDay }) => dueDay === "2025-07-22");
    expect(pence(month.employees.reduce((sum, employee) => sum + employee.incomeTax, 0))).toBe(total(june, TAX));
    expect(pence(month.due - month.credit + month.setOff)).toBe(pence(owed.reduce((sum, field) => sum + total(june, field), 0)));
  });

  it("has no more failing checks than the book without it", async () => {
    const before = loadDiyaGlData(resolve(ROOT, FIXTURE_BOOKS[product]));
    const failed = async (source) => {
      const page = await pageOf(source);
      const { results } = runBookChecks({ ...source, taxData: page.inputs.taxData, results: page.cells });
      return results.filter(({ status }) => status === "fail").map(({ id }) => id);
    };
    expect(await failed({ book, lines })).toEqual(await failed(before));
  });

  describe.runIf(hasLibreOffice())("in its package, worked out by LibreOffice", () => {
    let dir;
    let page;
    let workbook;

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), `payslip-tax-refund-${product}-`));
      page = await pageOf({ book, lines });
      workbook = await workbookOf(page.inputs, dir);
    }, TIMEOUT);
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it("has the month's tax below nil, and the refund in the net pay", async () => {
      const { sheet, rows } = WAGES_ROWS[product];
      const hub = await sheetCells(readFileSync(join(dir, HUB_WORKBOOK)));
      const inSheet = (column) => rows.reduce((sum, row) => sum + hub.get(`${sheet}!${column}${row}`).value, 0);
      expect(inSheet("D")).toBeCloseTo(total(june, TAX), 2);
      expect(inSheet("G")).toBeCloseTo(total(june, "diya-gl:netPay"), 2);
    });

    it("has the page's figure in each cell, and no failing check", () => {
      expect(differences(page.cells, workbook)).toEqual([]);
      expect(failing(workbook, page.inputs)).toEqual([]);
      expect(failing(page.cells, page.inputs)).toEqual([]);
    });

    it("reads back with the refund on the same payslips", async () => {
      const zip = new JSZip();
      for (const name of readdirSync(dir).filter((file) => file.endsWith(".xlsx"))) zip.file(name, readFileSync(join(dir, name)));
      const recalculated = await zip.generateAsync({ type: "uint8array" });
      const saved = await savePackageZip(book, lines);
      for (const bytes of [recalculated, saved.zip]) {
        const again = await readBookSource(bytes, saved.filename, { products: PRODUCTS });
        const slips = (from) =>
          payslipsOf(from, "2025-06")
            .map((line) => [line.detailComment, line.amount, line[TAX], line["diya-gl:netPay"]])
            .sort();
        expect(slips(again.lines)).toEqual(slips(june));
      }
    }, 60000);
  });
});

describe("a refund typed over a payslip", () => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, FIXTURE_BOOKS.ltd));
  const [payslip] = payslipsOf(lines, "2025-06");
  const params = { entryNumber: payslip.entryNumber, incomeTax: -120 };
  const taxOf = (changed) => changed.find(({ entryNumber }) => entryNumber === payslip.entryNumber)[TAX];

  it("is taken by the assistant's tool, which shows the figures that move", async () => {
    const session = createSession();
    loadIntoSession(session, book, lines);
    const edited = await TOOLS.edit_lines.handler(session, { edits: [{ edit: "changePayrollLine", params }] });
    expect(taxOf(edited.lines)).toBe(-120);
    expect(edited.movedFigures.length).toBeGreaterThan(0);
  }, 30000);

  it("is taken by the command line", () => {
    const dir = mkdtempSync(join(tmpdir(), "payslip-tax-refund-edit-"));
    try {
      writeFileSync(join(dir, "book.toml"), canonicalBookToml(book));
      writeFileSync(join(dir, "lines.jsonl"), canonicalLinesJsonl(lines, book));
      const args = [dir, "--by", "Example Keeper", "--edit", "changePayrollLine", "--params", JSON.stringify(params)];
      execFileSync(process.execPath, [resolve(ROOT, "app", "bin", "edit.js"), ...args], { stdio: "pipe" });
      const written = readFileSync(join(dir, "lines.jsonl"), "utf8").trim().split("\n");
      expect(taxOf(written.map((line) => JSON.parse(line)))).toBe(-120);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
