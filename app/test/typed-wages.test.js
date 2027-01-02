// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// typed-wages.test.js — a month's wages that a person typed over the formulas
// of the accounts workbook are read from there, one line a block, and every
// other month still comes from the payslips.

import { describe, it, expect, beforeAll } from "vitest";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { savePackageZip } from "../lib/product-workbook.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { workbookSetFromZipBytes } from "../lib/workbook-set.js";
import { bstExtractionMap, extractPayrollTransactions, TYPED_WAGES_NAMES } from "../lib/xlsx-exporter.js";
import { isLtdInputCell } from "../lib/anchors/ltd.js";
import { isSeInputCell } from "../lib/anchors/se.js";
import { accountOfLongCode } from "../lib/account-codes.js";
import { PRODUCTS } from "../lib/products.js";
import { rewrittenPackage, withCell } from "./helpers/older-packages.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 60000;
const HUB = "Financialaccounts.xlsx";

const withCells = (cells) => (xml) => Object.entries(cells).reduce((sheet, [cellRef, content]) => withCell(cellRef, content)(sheet), xml);
const typed = (figures) => Object.fromEntries(Object.entries(figures).map(([cellRef, value]) => [cellRef, { value }]));

const payrollOf = ({ lines }) => lines.filter((line) => line.sourceJournalID === "payroll");
const inMonth = (lines, month) => lines.filter((line) => line.postingDate.startsWith(month));
const sum = (lines, field) => Math.round(lines.reduce((total, line) => total + (line[field] ?? 0), 0) * 100) / 100;
const withoutNumbers = (lines) => lines.map(({ entryNumber, ...line }) => line);

function packageOf(example, wagesSheet) {
  const saved = {};
  const load = async () => {
    const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "precision-code-ltd", example));
    const unpaid = await savePackageZip(
      { ...book, employees: [] },
      lines.filter((line) => line.sourceJournalID !== "payroll"),
    );
    Object.assign(saved, await savePackageZip(book, lines), { withoutPayslips: unpaid.zip });
    saved.read = await readBookSource(saved.zip, saved.filename, { products: PRODUCTS });
  };
  const withTyped = (cells, zip = saved.zip) => rewrittenPackage(zip, { [HUB]: { sheets: { [wagesSheet]: withCells(cells) } } });
  const read = async (cells, zip) => readBookSource(await withTyped(cells, zip), saved.filename, { products: PRODUCTS });
  return { saved, load, read, withTyped };
}

describe("wages typed in the Company accounts", () => {
  const { saved, load, read, withTyped } = packageOf("full", "WagesInterface");
  beforeAll(load, TIMEOUT);

  it(
    "are one line for the employees and one for the directors, and the payslips give every other month",
    async () => {
      const source = await read(typed({ C4: 3000, D4: 400, E4: 150, F4: 50, H4: 200, C17: 1000, D17: 0, E17: 0, F17: 0, H17: 10 }));
      const [employees, directors] = inMonth(payrollOf(source), "2025-04");
      expect(employees).toMatchObject({
        "postingDate": "2025-04-30",
        "accountMainID": accountOfLongCode("ltd", "casual-wages"),
        "detailComment": TYPED_WAGES_NAMES.employees,
        "amount": 3000,
        "diya-gl:grossPay": 3000,
        "diya-gl:incomeTax": 400,
        "diya-gl:employeeNI": 150,
        "diya-gl:otherDeductions": 50,
        "diya-gl:employerNI": 200,
        "diya-gl:netPay": 2400,
      });
      expect(directors).toMatchObject({
        "postingDate": "2025-04-30",
        "accountMainID": accountOfLongCode("ltd", "directors-wages"),
        "detailComment": TYPED_WAGES_NAMES.directors,
        "amount": 1000,
        "diya-gl:employerNI": 10,
        "diya-gl:netPay": 1000,
      });
      expect(inMonth(payrollOf(source), "2025-04")).toHaveLength(2);

      const others = (lines) => withoutNumbers(payrollOf({ lines }).filter((line) => !line.postingDate.startsWith("2025-04")));
      expect(others(source.lines)).toEqual(others(saved.read.lines));
      expect(others(source.lines).length).toBeGreaterThan(20);

      const totals = source.book.employees.filter(({ name }) => Object.values(TYPED_WAGES_NAMES).includes(name));
      expect(totals.map(({ name, isDirector, grossPay }) => ({ name, isDirector, grossPay }))).toEqual([
        { name: TYPED_WAGES_NAMES.employees, isDirector: false, grossPay: 3000 },
        { name: TYPED_WAGES_NAMES.directors, isDirector: true, grossPay: 1000 },
      ]);
      expect(new Set(source.book.employees.map(({ employeeID }) => employeeID)).size).toBe(source.book.employees.length);
    },
    TIMEOUT,
  );

  it(
    "move cost from the employees to the directors when the payslips have both",
    async () => {
      const paid = inMonth(payrollOf(saved.read), "2025-05");
      const lines = inMonth(payrollOf(await read(typed({ C18: 2500 }))), "2025-05");
      expect(lines.map((line) => line.detailComment)).toEqual([TYPED_WAGES_NAMES.employees, TYPED_WAGES_NAMES.directors]);
      expect(lines[1].amount).toBe(2500);
      for (const field of ["amount", "diya-gl:incomeTax", "diya-gl:employeeNI", "diya-gl:employerNI"]) {
        expect(sum(lines, field), field).toBe(sum(paid, field));
      }
    },
    TIMEOUT,
  );

  it(
    "leave the employees with no line when the directors' pay is more than the payslips",
    async () => {
      const source = await read(typed({ C17: 1048, H17: 7.2 }), saved.withoutPayslips);
      expect(payrollOf(source)).toHaveLength(1);
      expect(payrollOf(source)[0]).toMatchObject({
        "detailComment": TYPED_WAGES_NAMES.directors,
        "amount": 1048,
        "diya-gl:employerNI": 7.2,
        "diya-gl:netPay": 1048,
      });
    },
    TIMEOUT,
  );

  it(
    "count a typed sum, and never the old saved figure of a formula that is still there",
    async () => {
      const paid = inMonth(payrollOf(saved.read), "2025-06");
      const stale = {
        D6: { formula: "[9]Jun!$N$1-D19", value: 999999 },
        C6: { formula: "1000+500", value: 1500 },
      };
      const [employees] = inMonth(payrollOf(await read(stale)), "2025-06");
      expect(employees.amount).toBe(1500);
      expect(employees["diya-gl:incomeTax"]).toBeLessThanOrEqual(sum(paid, "diya-gl:incomeTax"));
    },
    TIMEOUT,
  );

  it(
    "save as a package that reads back with the same wages",
    async () => {
      const source = await read(typed({ C4: 3000, D4: 400, E4: 150, F4: 50, H4: 200, C17: 1000, H17: 10, C21: 2500 }));
      const { zip, filename, leftOut = [] } = await savePackageZip(source.book, source.lines);
      expect(leftOut.filter((line) => line.sourceJournalID === "payroll")).toEqual([]);
      const again = await readBookSource(zip, filename, { products: PRODUCTS });
      const wagesOf = (read) => withoutNumbers(payrollOf(read)).map(({ documentReference, ...line }) => line);
      const inOrder = (lines) =>
        lines.sort((a, b) =>
          JSON.stringify([a.postingDate, a.detailComment]) < JSON.stringify([b.postingDate, b.detailComment]) ? -1 : 1,
        );
      expect(inOrder(wagesOf(again))).toEqual(inOrder(wagesOf(source)));
      const people = ({ book }) => book.employees.map(({ name, isDirector }) => ({ name, isDirector }));
      expect(people(again)).toEqual(people(source));
    },
    TIMEOUT,
  );

  it(
    "name the cell when it holds words or a figure below nil",
    async () => {
      await expect(read({ C4: { text: "see payroll" } })).rejects.toThrow(
        'Financialaccounts.xlsx, sheet WagesInterface, cell C4: the gross pay is "see payroll", which is not a figure',
      );
      await expect(read(typed({ H17: -20 }))).rejects.toThrow(
        "Financialaccounts.xlsx, sheet WagesInterface, cell H17: the employer's National Insurance is -£20.00",
      );
    },
    TIMEOUT,
  );

  it(
    "take a refund of tax with its sign, in a month with pay and in one without",
    async () => {
      const wages = { C4: 3000, D4: -400, E4: 150, F4: 50, H4: 200, C17: 1000, D17: 0, E17: 0, F17: 0, H17: 10 };
      const withPay = inMonth(payrollOf(await read(typed(wages))), "2025-04");
      expect(withPay.map((line) => line["diya-gl:incomeTax"])).toEqual([-400, 0]);
      expect(withPay[0]["diya-gl:netPay"]).toBe(3200);
      const refundAlone = inMonth(payrollOf(await read(typed({ ...wages, C4: 0, E4: 0, F4: 0, H4: 0 }))), "2025-04");
      expect(refundAlone.map((line) => [line.amount, line["diya-gl:incomeTax"], line["diya-gl:netPay"]])).toEqual([
        [0, -400, 400],
        [1000, 0, 1000],
      ]);
    },
    TIMEOUT,
  );

  it(
    "point back at the cells they came from",
    async () => {
      const set = await workbookSetFromZipBytes(await withTyped(typed({ C4: 3000 })));
      const extractionMap = bstExtractionMap("ltd");
      await extractPayrollTransactions(set, "ltd", extractionMap);
      expect(extractionMap.lineForCell(HUB, "WagesInterface", "C4")).toMatchObject({ file: HUB, sheet: "WagesInterface", index: 0 });
    },
    TIMEOUT,
  );

  it(
    "are not listed as typed over a formula, and the net pay beside them is",
    async () => {
      const wages = typed({ C4: 3000, D4: 400, E4: 150, F4: 50, H4: 200, C17: 1000, D17: 0, E17: 0, F17: 0, H17: 10 });
      expect((await read(wages)).overtyped).toEqual({});
      expect((await read(typed({ M5: 35 }))).overtyped).toEqual({});
      expect(Object.keys((await read({ ...wages, ...typed({ G4: 2400 }) })).overtyped)).toEqual([`${HUB}!WagesInterface!G4`]);
    },
    TIMEOUT,
  );

  it("are cells for a person to fill in, and the net pay is not", () => {
    for (const cellRef of ["C4", "D9", "E15", "F17", "H28", "M4", "M28"])
      expect(isLtdInputCell(HUB, "WagesInterface", cellRef), cellRef).toBe(true);
    for (const cellRef of ["G4", "C16", "C29", "I4", "M16"]) expect(isLtdInputCell(HUB, "WagesInterface", cellRef), cellRef).toBe(false);
  });
});

describe("wages typed in the Self Employed accounts", () => {
  const { saved, load, read } = packageOf("advanced", "Wagesinterface");
  beforeAll(load, TIMEOUT);

  it(
    "are one line a month, and the payslips give every other month",
    async () => {
      const source = await read(typed({ C15: 2000, D15: 200, E15: 100, F15: 30, H15: 90 }));
      const march = inMonth(payrollOf(source), "2026-03");
      expect(march).toHaveLength(1);
      expect(march[0]).toMatchObject({
        "postingDate": "2026-03-31",
        "detailComment": TYPED_WAGES_NAMES.employees,
        "amount": 2000,
        "diya-gl:incomeTax": 200,
        "diya-gl:employeeNI": 100,
        "diya-gl:otherDeductions": 30,
        "diya-gl:employerNI": 90,
        "diya-gl:netPay": 1670,
      });
      const others = (lines) => withoutNumbers(payrollOf({ lines }).filter((line) => !line.postingDate.startsWith("2026-03")));
      expect(others(source.lines)).toEqual(others(saved.read.lines));
    },
    TIMEOUT,
  );

  it(
    "take a figure that nobody typed from the payslips",
    async () => {
      const paid = inMonth(payrollOf(saved.read), "2025-08");
      const [line] = inMonth(payrollOf(await read(typed({ C8: 9000 }))), "2025-08");
      expect(line.amount).toBe(9000);
      for (const field of ["diya-gl:incomeTax", "diya-gl:employeeNI", "diya-gl:employerNI"]) expect(line[field]).toBe(sum(paid, field));
    },
    TIMEOUT,
  );

  it(
    "are read where there is no payslip at all, and save as a package that reads back the same",
    async () => {
      const months = Array.from({ length: 12 }, (_, index) => 4 + index);
      const cells = Object.assign({}, ...months.map((row) => typed({ [`C${row}`]: 1200 + row, [`D${row}`]: 40, [`H${row}`]: 15 })));
      const source = await read(cells, saved.withoutPayslips);
      expect(payrollOf(source).map(({ postingDate, amount }) => [postingDate.slice(0, 7), amount])).toEqual(
        months.map((row, index) => [new Date(Date.UTC(2025, 3 + index, 1)).toISOString().slice(0, 7), 1200 + row]),
      );
      const { zip, filename } = await savePackageZip(source.book, source.lines);
      expect(payrollOf(await readBookSource(zip, filename, { products: PRODUCTS }))).toEqual(payrollOf(source));
    },
    TIMEOUT,
  );

  it(
    "are not listed as typed over a formula, and the net pay beside them is",
    async () => {
      const wages = typed({ C15: 2000, D15: 200, E15: 100, F15: 30, H15: 90 });
      expect((await read(wages)).overtyped).toEqual({});
      expect(Object.keys((await read({ ...wages, ...typed({ G15: 1670 }) })).overtyped)).toEqual([`${HUB}!Wagesinterface!G15`]);
    },
    TIMEOUT,
  );

  it("are cells for a person to fill in, and the net pay is not", () => {
    for (const cellRef of ["C4", "D9", "E15", "F7", "H12"]) expect(isSeInputCell(HUB, "Wagesinterface", cellRef), cellRef).toBe(true);
    for (const cellRef of ["G4", "C3", "C16", "I4"]) expect(isSeInputCell(HUB, "Wagesinterface", cellRef), cellRef).toBe(false);
  });
});
