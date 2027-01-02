// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-figures.recalc.spec.js — the profit of a book read from a package
// equals the one that LibreOffice works out in it, where the payroll is on the
// weekly blocks of the Payslips tabs, where the wages sheet holds figures that
// no payslip has, and where a book of five employees has a typed total too.

import { describe, it, expect } from "vitest";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";
import JSZip from "jszip";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { PRODUCTS } from "../lib/products.js";
import { TYPED_WAGES_NAMES } from "../lib/xlsx-exporter.js";
import { HUB_WORKBOOK, recalculateSet, sheetCells } from "../lib/workbook-recalc.js";
import { pageOf } from "./helpers/recalculated-book.js";
import { serialOf } from "./helpers/any-year-package.js";
import { FIXTURE_BOOKS, RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 900000;
const PAYSLIPS = "Payslips.xlsx";

const PROFIT = {
  ltd: {
    wagesSheet: "WagesInterface",
    sheet: "MnthP&L",
    cells: { "employees' wages": "B18", "directors' wages": "B19", "employer's National Insurance": "B20", "profit": "B45" },
  },
  se: { wagesSheet: "Wagesinterface", sheet: "Profit & Loss Account", cells: { "wages": "B21", "net profit": "B39" } },
};

// A workbook with two tabs in each other's place: May gets June's five weekly
// blocks, and June gets May's four.
async function withSheetsExchanged(bytes, one, other) {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("xl/workbook.xml").async("string");
  const idOf = (name) => new RegExp(`<sheet [^>]*name="${name}"[^>]*r:id="(\\w+)"`).exec(xml)[1];
  const [oneId, otherId] = [idOf(one), idOf(other)];
  const exchanged = xml.replace(/(<sheet [^>]*name="(\w+)"[^>]*r:id=")\w+"/g, (sheet, before, name) =>
    name === one ? `${before}${otherId}"` : name === other ? `${before}${oneId}"` : sheet,
  );
  zip.file("xl/workbook.xml", exchanged);
  return zip.generateAsync({ type: "uint8array" });
}

const isPayroll = (line) => line.sourceJournalID === "payroll";

async function workbooksOf(book, lines) {
  const { files, leftOut = [] } = await saveWorkbookFiles(book, lines);
  return {
    workbooks: Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes])),
    leftOut,
  };
}

async function withWrites(workbooks, writes) {
  const changed = { ...workbooks };
  for (const [file, sheets] of Object.entries(writes)) {
    changed[file] = await applyCellWrites(changed[file], sheets, { refreshFormulaResults: false });
  }
  return changed;
}

async function readFrom(workbooks) {
  const zip = new JSZip();
  for (const [name, bytes] of Object.entries(workbooks)) zip.file(name, bytes);
  return readBookSource(await zip.generateAsync({ type: "uint8array" }), "package.zip", { products: PRODUCTS });
}

async function recalculated(product, name, workbooks) {
  const dir = join(ROOT, "target", "workbook-recalc", product, "payroll-figures", name);
  rmSync(dir, { recursive: true, force: true });
  const files = await recalculateSet(workbooks, dir);
  const hub = await sheetCells(files[HUB_WORKBOOK]);
  const { sheet, cells } = PROFIT[product];
  const figures = Object.fromEntries(
    Object.entries(cells).map(([figure, cell]) => [figure, Math.round((hub.get(`${sheet}!${cell}`)?.value || 0) * 100) / 100]),
  );
  return { files, figures, hub };
}

async function onPage(product, source) {
  const page = await pageOf(source);
  const { sheet, cells } = PROFIT[product];
  return Object.fromEntries(Object.entries(cells).map(([figure, cell]) => [figure, Math.round(page.cells[sheet][cell] * 100) / 100]));
}

// The package worked out by LibreOffice, the book read from it, and that book
// saved and worked out again, each with the same profit.
async function sameProfit(product, name, workbooks) {
  const before = await recalculated(product, name, workbooks);
  const source = await readFrom(before.files);
  expect(await onPage(product, source)).toEqual(before.figures);
  const again = await recalculated(product, `${name}-again`, (await workbooksOf(source.book, source.lines)).workbooks);
  expect(again.figures).toEqual(before.figures);
  return { source, before };
}

const fixtureOf = (product) => loadDiyaGlData(join(ROOT, FIXTURE_BOOKS[product]));

async function packageWithNoPayslip(product) {
  const { book, lines } = fixtureOf(product);
  return (
    await workbooksOf(
      book,
      lines.filter((line) => !isPayroll(line)),
    )
  ).workbooks;
}

// A weekly payslip as a person types it: the pay in the overtime column, from
// which the row works out the gross pay and the net pay.
const weekly = (row, pay) => ({
  [`L${row}`]: pay,
  [`N${row}`]: pay / 10,
  [`O${row}`]: 12,
  [`P${row}`]: 3,
  [`Q${row}`]: 5,
  [`T${row}`]: 20,
});
const PAID_WEEKLY = { D28: "W", D54: "w" };

const WEEKLY_PAY = {
  Apr: { ...weekly(11, 500), ...weekly(21, 510), ...weekly(12, 300) },
  Jun: { ...weekly(51, 520) },
  Mar: { ...weekly(61, 530), ...weekly(62, 310) },
};
const WEEKLY_GROSS = { Apr: [1010, 300], Jun: [520], Mar: [530, 310] };

describe.each(RUN_PRODUCTS.filter((product) => PROFIT[product]))("the payroll of a %s package", (product) => {
  const { wagesSheet } = PROFIT[product];

  it(
    "is read from the weekly blocks",
    async () => {
      const workbooks = await withWrites(await packageWithNoPayslip(product), { [PAYSLIPS]: { Employee: PAID_WEEKLY, ...WEEKLY_PAY } });
      const { source } = await sameProfit(product, "weekly", workbooks);
      const paid = source.lines.filter(isPayroll);
      expect(paid.map((line) => [line.postingDate.slice(0, 7), line.amount])).toEqual([
        ...WEEKLY_GROSS.Apr.map((amount) => ["2025-04", amount]),
        ...WEEKLY_GROSS.Jun.map((amount) => ["2025-06", amount]),
        ...WEEKLY_GROSS.Mar.map((amount) => ["2026-03", amount]),
      ]);
      const [first, second] = source.book.employees;
      expect(paid.map((line) => line.detailComment)).toEqual([first.name, second.name, first.name, first.name, second.name]);
      expect([first, second].map(({ payFrequency, grossPay }) => [payFrequency, grossPay])).toEqual([
        ["weekly", 500],
        ["weekly", 300],
      ]);
    },
    TIMEOUT,
  );

  it(
    "is read from the weekly and the monthly blocks of a year whose weeks fall in other months",
    async () => {
      const workbooks = await packageWithNoPayslip(product);
      workbooks[PAYSLIPS] = await withSheetsExchanged(workbooks[PAYSLIPS], "May", "Jun");
      const monthlyPaid = fixtureOf(product).book.employees[1].name;
      const moved = await withWrites(workbooks, {
        [PAYSLIPS]: {
          Employee: { D28: "W" },
          May: { ...weekly(51, 520), ...weekly(62, 2000), M59: serialOf("2025-05-31") },
          Jun: { ...weekly(41, 540), ...weekly(52, 2100), M49: serialOf("2025-06-30") },
        },
      });
      const { source } = await sameProfit(product, "moved-weeks", moved);
      const paidWeekly = fixtureOf(product).book.employees[0].name;
      expect(source.lines.filter(isPayroll).map((line) => [line.postingDate, line.amount, line.detailComment])).toEqual([
        ["2025-05-31", 2000, monthlyPaid],
        ["2025-05-31", 520, paidWeekly],
        ["2025-06-30", 2100, monthlyPaid],
        ["2025-06-30", 540, paidWeekly],
      ]);
    },
    TIMEOUT,
  );

  it(
    "goes by the employee of a payslip whose name the sheet's own formula fills",
    async () => {
      const { employees } = fixtureOf(product).book;
      const may = Object.assign(...employees.map((_, position) => weekly(51 + position, 1000 * (position + 1))));
      const workbooks = await withWrites(await packageWithNoPayslip(product), {
        [PAYSLIPS]: { May: { ...may, M49: serialOf("2025-05-31"), D51: "1257L" } },
      });
      const { source, before } = await sameProfit(product, "names-by-formula", workbooks);
      const paid = source.lines.filter(isPayroll);
      expect(paid.map((line) => [line.detailComment, line.amount])).toEqual(
        employees.map(({ name }, position) => [name, 1000 * (position + 1)]),
      );
      expect(source.book.employees[0].taxCode).toBe("1257L");
      if (product !== "ltd") return;
      const directorsPay = employees.reduce((total, { isDirector }, position) => total + (isDirector ? 1000 * (position + 1) : 0), 0);
      expect(directorsPay).toBeGreaterThan(0);
      const otherwisePaid = source.lines
        .filter((line) => !isPayroll(line) && line.accountMainID === "directors-wages")
        .reduce((total, line) => total + line.amount, 0);
      expect(before.figures["directors' wages"]).toBe(directorsPay + otherwisePaid);
      expect(paid.filter(({ accountMainID }) => accountMainID === "directors-wages").map(({ detailComment }) => detailComment)).toEqual(
        employees.filter(({ isDirector }) => isDirector).map(({ name }) => name),
      );
    },
    TIMEOUT,
  );

  it(
    "recovers the statutory pay of a business that its Employee sheet marks for Small Employers' Relief",
    async () => {
      const { book, lines } = fixtureOf(product);
      const { workbooks } = await workbooksOf(book, lines);
      const marked = { [PAYSLIPS]: { Employee: { M11: "Y" }, Jul: { G51: "SMP", H51: 400 } } };
      const { source, before } = await sameProfit(product, "small-employer", await withWrites(workbooks, marked));
      const statutoryPayRecovered = { smp: { reclaimed: 400, compensation: 34 } };
      expect(source.book.employerPaymentSummaries).toEqual([
        { taxYear: "2025-26", taxMonth: 4, statutoryPayRecovered, smallEmployersRelief: true },
      ]);
      const unmarked = await recalculated(
        product,
        "larger-employer",
        await withWrites(workbooks, { [PAYSLIPS]: { Jul: marked[PAYSLIPS].Jul } }),
      );
      expect(before.figures).not.toEqual(unmarked.figures);
    },
    TIMEOUT,
  );

  it.runIf(product === "se")(
    "has five people's payslips in a month beside an employer's pension with none",
    async () => {
      const { book, lines } = fixtureOf(product);
      const inApril = (line) => isPayroll(line) && line.postingDate.startsWith("2025-04");
      const { "diya-gl:employeeID": _employeeID, ...payslip } = lines.find(inApril);
      const five = Array.from({ length: 5 }, (_, index) => ({
        ...payslip,
        entryNumber: `APRIL-${index}`,
        detailComment: `Person ${index}`,
      }));
      const pension = {
        ...payslip,
        "entryNumber": "A-PENSION",
        "detailComment": TYPED_WAGES_NAMES.employees,
        "amount": 0,
        "diya-gl:pensionEmployer": 60,
      };
      for (const field of ["grossPay", "incomeTax", "employeeNI", "employerNI", "netPay"]) pension[`diya-gl:${field}`] = 0;
      const { workbooks } = await workbooksOf(book, [...lines.filter((line) => !inApril(line)), pension, ...five]);
      const { source } = await sameProfit(product, "five-people", workbooks);
      expect(source.lines.filter((line) => inApril(line) && line.amount > 0)).toHaveLength(5);
    },
    TIMEOUT,
  );

  it(
    "takes the employer's pension of a month with payslips and of one with none",
    async () => {
      const { book, lines } = fixtureOf(product);
      const { workbooks } = await workbooksOf(
        book,
        lines.filter((line) => !isPayroll(line) || !line.postingDate.startsWith("2025-07")),
      );
      const pension = product === "ltd" ? { N4: 60, N17: 40, N7: 25 } : { J4: 60, J7: 25 };
      const { source } = await sameProfit(product, "pension", await withWrites(workbooks, { [HUB_WORKBOOK]: { [wagesSheet]: pension } }));
      const withPension = source.lines.filter((line) => line["diya-gl:pensionEmployer"]);
      expect(withPension.reduce((total, line) => total + line["diya-gl:pensionEmployer"], 0)).toBe(product === "ltd" ? 125 : 85);
      expect(withPension.find((line) => line.postingDate === "2025-07-31")).toMatchObject({
        amount: 0,
        detailComment: TYPED_WAGES_NAMES.employees,
      });
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("the figures that only a Company's wages sheet has", () => {
  const employerNIByMonth = (lines) => {
    const months = ["04", "05", "06", "07", "08", "09", "10", "11", "12", "01", "02", "03"];
    const inMonth = (month) => lines.filter((line) => isPayroll(line) && line.postingDate.slice(5, 7) === month);
    return months.map((month) => Math.round(inMonth(month).reduce((total, line) => total + line["diya-gl:employerNI"], 0) * 100) / 100);
  };

  it(
    "give Class 1A, the CIS set off, and an Employment Allowance used month by month or typed in one cell",
    async () => {
      const { book, lines } = fixtureOf("ltd");
      const { workbooks } = await workbooksOf(book, lines);
      const employerNI = employerNIByMonth(lines);
      const byMonth = Object.fromEntries(employerNI.map((amount, index) => [`P${4 + index}`, amount]));
      const inOneCell = { P15: Math.round(employerNI.reduce((total, amount) => total + amount, 0) * 100) / 100 };
      for (const [name, allowance] of Object.entries({ "allowance-by-month": byMonth, "allowance-in-one-cell": inOneCell })) {
        const wages = { O4: 20, Q4: 15, Q6: 30, ...allowance };
        const { source, before } = await sameProfit(
          "ltd",
          name,
          await withWrites(workbooks, { [HUB_WORKBOOK]: { WagesInterface: wages } }),
        );
        expect(source.lines.reduce((total, line) => total + (line["diya-gl:class1ANI"] ?? 0), 0)).toBe(20);
        const summaries = source.book.employerPaymentSummaries;
        expect(summaries.at(-1)).toMatchObject({ taxYear: "2025-26", cisDeductionsSuffered: 45 });
        expect(summaries.filter(({ employmentAllowance }) => employmentAllowance)).toHaveLength(1);
        const page = await pageOf(source);
        expect(page.cells.TrialBalance.EJ34).toBeCloseTo(before.hub.get("TrialBalance!EJ34").value, 2);
        expect(page.cells.TrialBalance.EJ32).toBeCloseTo(before.hub.get("TrialBalance!EJ32").value, 2);
      }
    },
    TIMEOUT,
  );

  it(
    "give a month whose student loans alone were typed",
    async () => {
      const { book, lines } = fixtureOf("ltd");
      const { workbooks } = await workbooksOf(book, lines);
      const { source, before } = await sameProfit(
        "ltd",
        "student-loan",
        await withWrites(workbooks, { [HUB_WORKBOOK]: { WagesInterface: { M5: 35 } } }),
      );
      const may = source.lines.filter((line) => isPayroll(line) && line.postingDate.startsWith("2025-05"));
      expect(may.find((line) => line.detailComment === TYPED_WAGES_NAMES.employees)["diya-gl:studentLoan"]).toBe(35);
      const page = await pageOf(source);
      expect(page.cells.TrialBalance.EJ29).toBeCloseTo(before.hub.get("TrialBalance!EJ29").value, 2);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("a Company book of five employees with a typed total", () => {
  it(
    "saves the total where the accounts add it, and reads back the same",
    async () => {
      const { book, lines } = fixtureOf("ltd");
      const five = Array.from(
        { length: 5 },
        (_, index) =>
          book.employees[index] ?? { ...book.employees[0], employeeID: `EMP-${index}`, name: `Example Person ${index}`, isDirector: false },
      );
      const { workbooks } = await workbooksOf({ ...book, employees: five }, lines);
      const typed = { C6: 3000, D6: 300, E6: 90, F6: 25, H6: 140, C19: 1048, D19: 0, E19: 0, F19: 0, H19: 7 };
      const { source } = await sameProfit(
        "ltd",
        "five-employees",
        await withWrites(workbooks, { [HUB_WORKBOOK]: { WagesInterface: typed } }),
      );
      expect(source.book.employees).toHaveLength(7);
      const again = await readFrom((await workbooksOf(source.book, source.lines)).workbooks);
      const wagesOf = (read) => read.lines.filter(isPayroll).map(({ entryNumber, ...line }) => line);
      expect(wagesOf(again)).toEqual(wagesOf(source));
    },
    TIMEOUT,
  );
});
