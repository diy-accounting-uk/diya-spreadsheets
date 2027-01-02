// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-figures.test.js — where the payroll figures that no monthly payslip
// has go in a book, what is refused or named when a book cannot hold one, and
// where a Company package puts a typed total that has no payslip row.

import { describe, it, expect, beforeAll } from "vitest";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { linesWithoutAPlace } from "../lib/lines-without-a-place.js";
import { savePackageZip } from "../lib/product-workbook.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { workbookSetFromZipBytes } from "../lib/workbook-set.js";
import { bstExtractionMap, extractPayrollTransactions, TYPED_WAGES_NAMES } from "../lib/xlsx-exporter.js";
import { payeByTaxMonth } from "../lib/paye-report.js";
import { PRODUCTS } from "../lib/products.js";
import { rewrittenPackage, withCell } from "./helpers/older-packages.js";
import { payRunBook, PAY_RUN } from "./helpers/ltd-pay-run.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 120000;
const HUB = "Financialaccounts.xlsx";

const withCells = (cells) => (xml) => Object.entries(cells).reduce((sheet, [cellRef, content]) => withCell(cellRef, content)(sheet), xml);
const figures = (cells) => withCells(Object.fromEntries(Object.entries(cells).map(([cellRef, value]) => [cellRef, { value }])));
const isPayroll = (line) => line.sourceJournalID === "payroll";
const inApril = (line) => isPayroll(line) && line.postingDate.startsWith("2025-04");

describe("the payroll figures of a Company package that no monthly payslip has", () => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "precision-code-ltd", "full"));
  let zip;
  let filename;
  const read = async (changes) => readBookSource(await rewrittenPackage(zip, changes), filename, { products: PRODUCTS });

  beforeAll(async () => {
    ({ zip, filename } = await savePackageZip(book, lines));
  }, TIMEOUT);

  it(
    "put a pension on the payslip that it can only belong to, and on the block's total where there are more",
    async () => {
      const payslips = lines.filter(inApril);
      const directors = new Set(book.employees.filter(({ isDirector }) => isDirector).map(({ name }) => name));
      expect(payslips.filter((line) => directors.has(line.detailComment))).toHaveLength(1);
      expect(payslips.length).toBeGreaterThan(2);

      const source = await read({ [HUB]: { sheets: { WagesInterface: figures({ N4: 60, N17: 40 }) } } });
      const withPension = source.lines.filter((line) => line["diya-gl:pensionEmployer"]);
      expect(withPension.map((line) => [line.detailComment, line.amount > 0, line["diya-gl:pensionEmployer"]])).toEqual([
        [[...directors][0], true, 40],
        [TYPED_WAGES_NAMES.employees, false, 60],
      ]);
    },
    TIMEOUT,
  );

  it(
    "add up an employee's weekly payslips of a month, each row traced to the line",
    async () => {
      const changed = await rewrittenPackage(zip, {
        "Payslips.xlsx": {
          sheets: { Apr: figures({ M11: 500, N11: 50, O11: 12, R11: 438, T11: 20, M21: 510, N21: 51, O21: 12, R21: 447, T21: 20 }) },
        },
      });
      const extractionMap = bstExtractionMap("ltd");
      const april = (await extractPayrollTransactions(await workbookSetFromZipBytes(changed), "ltd", extractionMap)).filter(inApril);
      expect(april.at(-1)).toMatchObject({
        "postingDate": april[0].postingDate,
        "detailComment": book.employees[0].name,
        "amount": 1010,
        "diya-gl:incomeTax": 101,
        "diya-gl:employeeNI": 24,
        "diya-gl:employerNI": 40,
        "diya-gl:netPay": 885,
      });
      const traced = ["M11", "M21"].map((cellRef) => extractionMap.lineForCell("Payslips.xlsx", "Apr", cellRef)?.entryNumber);
      expect(traced).toEqual([april.at(-1).entryNumber, april.at(-1).entryNumber]);
    },
    TIMEOUT,
  );

  it(
    "name an Employment Allowance that no claim gives, and hold no claim for it",
    async () => {
      const source = await read({ [HUB]: { sheets: { WagesInterface: figures({ P4: 1.23, P9: 4.56 }) } } });
      expect(source.book.employerPaymentSummaries).toBeUndefined();
      const named = source.notCarried.filter(({ path }) => path === "employerPaymentSummaries[].employmentAllowance");
      expect(named.map(({ reason }) => reason.slice(0, 26))).toEqual(["WagesInterface!P4 uses £1.", "WagesInterface!P9 uses £4."]);
    },
    TIMEOUT,
  );

  it(
    "are refused by the cell below nil, and by the heading when a tab has lost its own",
    async () => {
      await expect(read({ [HUB]: { sheets: { WagesInterface: figures({ N4: -60 }) } } })).rejects.toThrow(
        "sheet WagesInterface, cell N4: the employer's pension is -£60.00",
      );
      await expect(read({ "Payslips.xlsx": { sheets: { May: withCells({ B48: { text: "PAY" } }) } } })).rejects.toThrow(
        'Payslips.xlsx, sheet May: the heading "MONTHLY PAYROLL" is not in column B.',
      );
    },
    TIMEOUT,
  );
});

describe("a Company pay run saved as a package", () => {
  it(
    "is read back with the pension, Class 1A and the claim of the Employment Allowance",
    async () => {
      const { book, lines } = payRunBook();
      const { zip, filename } = await savePackageZip(book, lines);
      const source = await readBookSource(zip, filename, { products: PRODUCTS });
      const totalOf = (field) => source.lines.reduce((total, line) => total + (line[field] ?? 0), 0);
      expect(totalOf("diya-gl:pensionEmployer")).toBe(PAY_RUN.pensionEmployer);
      expect(totalOf("diya-gl:class1ANI")).toBe(PAY_RUN.class1ANI);
      expect(source.book.employerPaymentSummaries).toEqual([
        { taxYear: "2025-26", taxMonth: 1, employmentAllowance: true, statutoryPayRecovered: { smp: { reclaimed: 276 } } },
      ]);
    },
    TIMEOUT,
  );
});

describe("a Company book with a refund of tax, maternity pay that it recovers and the Employment Allowance in one month", () => {
  it(
    "ends with the same credit after it is saved and read back",
    async () => {
      const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "precision-code-ltd", "full"));
      const [payslip] = lines.filter(inApril);
      const paid = (entryNumber, postingDate, gross, figures) => ({
        ...payslip,
        entryNumber,
        postingDate,
        "amount": gross,
        "diya-gl:grossPay": gross,
        "diya-gl:incomeTax": gross / 10,
        "diya-gl:employeeNI": gross / 20,
        "diya-gl:employerNI": gross / 8,
        "diya-gl:netPay": gross * 0.85,
        ...figures,
      });
      const april = { "diya-gl:incomeTax": -300, "diya-gl:netPay": 1060, "diya-gl:statutoryMaternityPay": 700 };
      const payroll = [paid("P-1", "2025-04-30", 800, april), paid("P-2", "2025-05-30", 1000)];
      const summary = { taxYear: "2025-26", taxMonth: 1, employmentAllowance: true, statutoryPayRecovered: { smp: { reclaimed: 644 } } };
      const own = { ...book, employerPaymentSummaries: [summary] };
      const ownLines = [...lines.filter((line) => line.sourceJournalID !== "payroll"), ...payroll];
      const { zip, filename } = await savePackageZip(own, ownLines);
      const source = await readBookSource(zip, filename, { products: PRODUCTS });
      const left = (one, all) => payeByTaxMonth(one, all).creditsLeft;
      expect(left(own, ownLines)).toEqual([{ taxYear: "2025-26", amount: 754 }]);
      expect(left(source.book, source.lines)).toEqual(left(own, ownLines));
    },
    TIMEOUT,
  );
});

describe("a month of a Self Employed book with more people than its tab has rows", () => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "precision-code-ltd", "advanced"));
  const { "diya-gl:employeeID": _employeeID, ...payslip } = lines.find(inApril);
  const aprilOf = (count) => [
    ...lines.filter((line) => !inApril(line)),
    ...Array.from({ length: count }, (_, index) => ({
      ...payslip,
      "entryNumber": `APRIL-${index + 1}`,
      "detailComment": `Example Person ${index + 1}`,
      "amount": 1000 + index,
      "diya-gl:grossPay": 1000 + index,
    })),
  ];
  const pensionAlone = {
    "entryNumber": "A-PENSION",
    "sourceJournalID": "payroll",
    "postingDate": payslip.postingDate,
    "accountMainID": payslip.accountMainID,
    "detailComment": TYPED_WAGES_NAMES.employees,
    "amount": 0,
    "diya-gl:grossPay": 0,
    "diya-gl:pensionEmployer": 60,
  };

  it(
    "is refused, by the name, the month and the amount that has no row",
    async () => {
      await expect(savePackageZip(book, aprilOf(6))).rejects.toThrow(
        'The package has no row for "Example Person 6" in April 2025, £1,005.00: a Payslips tab holds five people, and the month has 6.',
      );
    },
    TIMEOUT,
  );

  it(
    "holds five people beside an employer's pension that has no payslip",
    async () => {
      const [first, ...others] = aprilOf(5).filter(inApril);
      const saved = [...lines.filter((line) => !inApril(line)), pensionAlone, first, ...others];
      const { zip, filename } = await savePackageZip(book, saved);
      const april = (await readBookSource(zip, filename, { products: PRODUCTS })).lines.filter(inApril);
      const paid = april.filter(({ amount }) => amount > 0).map(({ amount }) => amount);
      expect(paid.toSorted((a, b) => a - b)).toEqual([1000, 1001, 1002, 1003, 1004]);
      expect(april.reduce((total, line) => total + (line["diya-gl:pensionEmployer"] ?? 0), 0)).toBe(60);
    },
    TIMEOUT,
  );
});

describe("a typed total in a Company book of five employees", () => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "precision-code-ltd", "full"));
  const person = (index) => ({ ...book.employees[0], employeeID: `EMP-${index}`, name: `Example Person ${index}`, isDirector: false });
  const employees = [...Array.from({ length: 5 }, (_, index) => book.employees[index] ?? person(index))];
  const total = { ...person(6), name: TYPED_WAGES_NAMES.employees };
  const totalLine = {
    ...lines.find(inApril),
    "entryNumber": "TYPED-1",
    "detailComment": total.name,
    "amount": 3000,
    "diya-gl:grossPay": 3000,
  };
  delete totalLine["diya-gl:employeeID"];

  it("is not among the lines that the workbook leaves out, as an employee with no row is", () => {
    const sixth = { ...totalLine, entryNumber: "SIXTH-1", detailComment: "Sixth Person" };
    const of = (line) => linesWithoutAPlace({ ...book, employees: [...employees, total, person(7)] }, [line], "ltd");
    expect(of(totalLine)).toEqual([]);
    expect(of(sixth)).toMatchObject([{ entryNumber: "SIXTH-1", reason: "the workbook has no payslip row for its employee." }]);
  });

  it("refuses, by its month and its amount, a total beside payslips", async () => {
    await expect(savePackageZip({ ...book, employees: [...employees, total] }, [...lines, totalLine])).rejects.toThrow(
      `The package has no row for "${total.name}" in April 2025, £3,000.00: a Payslips tab holds five employees`,
    );
  });
});
