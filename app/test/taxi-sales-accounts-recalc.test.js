// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// taxi-sales-accounts-recalc.test.js — a Taxi Driver book with a sale on every
// sales account that its workbook holds. The workbook, recalculated by
// LibreOffice, and the report agree on each figure, and the quarterly update
// takes the same turnover.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse as parseTOML } from "smol-toml";
import { describe, expect, it } from "vitest";
import { accountOfLongCode } from "../lib/account-codes.js";
import { deriveItsaAnnualSubmission, deriveItsaQuarterlyUpdate } from "../lib/derivations/index.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { diyaGlToScenario, extractTaxDataFromBook, loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { generateSpreadsheet } from "../lib/generator.js";
import { calculateExpectedTax } from "../lib/tax/income-tax.js";
import { hasLibreOffice, runSpreadsheet } from "../lib/spreadsheet-runner.js";
import { cellWrites, checkCompliance, standardReads } from "../products/taxi.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;

const ROOT = process.cwd();
const TAXI_DIR = resolve(ROOT, "app", "templates", "taxi");
const PROFIT_AND_LOSS = "Profit & Loss Acc";
// Each account of the Taxi Driver chart whose sale the writer puts in the takings column of a Sales tab.
const TAKINGS = ["fares", "sales-product-c", "other-income", "investment-grants-received", "bad-debts-written-off"].map((code) =>
  accountOfLongCode("taxi", code),
);
const BAD_DEBTS = accountOfLongCode("taxi", "bad-debts-written-off");
const OTHER_INCOME = accountOfLongCode("taxi", "other-business-income");

const saleOn = (accountMainID, index) => ({
  entryNumber: `X-${index}`,
  sourceJournalID: "sales",
  postingDate: `2025-06-${String(index + 9).padStart(2, "0")}`,
  accountMainID,
  amount: accountMainID === BAD_DEBTS ? 100.37 : 1000 * 2 ** index + 0.37,
  documentType: accountMainID === BAD_DEBTS ? "credit-note" : "invoice",
  detailComment: "Someone",
  taxCode: "NA",
});

const driver = loadDiyaGlData(resolve(ROOT, "examples", "basic-taxi-driver", "taxi"));
const taxData = extractTaxDataFromBook(driver.book, "taxi");
const reportOf = (lines) => calculateFromDiyaGl(driver.book, lines, "taxi", taxData, diyaGlToScenario(driver.book, lines, "taxi"));
const profitAndLossOf = (lines) => reportOf(lines)[PROFIT_AND_LOSS];

describe("a sale in a Taxi Driver book", () => {
  const before = profitAndLossOf(driver.lines);

  it.each(["sales-product-c", "other-income", "investment-grants-received"].map((code) => [code, accountOfLongCode("taxi", code)]))(
    "on %s is turnover, in the year and in its month",
    (_, account) => {
      const after = profitAndLossOf([...driver.lines, saleOn(account, 1)]);
      expect([after.B5 - before.B5, after.B24 - before.B24]).toEqual([2000, 0]);
      expect(after.E5 - before.E5).toBeCloseTo(2000.37, 2);
    },
  );

  it("on bad-debts-written-off comes off turnover when it is a debt written off", () => {
    const written = { ...saleOn(BAD_DEBTS, 1), amount: 50 };
    const after = profitAndLossOf([...driver.lines, written]);
    expect([after.B5 - before.B5, after.B24 - before.B24]).toEqual([-50, 0]);
  });

  it("on other-business-income is other income", () => {
    const after = profitAndLossOf([...driver.lines, saleOn(OTHER_INCOME, 1)]);
    expect(after.B5 - before.B5).toBe(0);
    expect(after.B24 - before.B24).toBeCloseTo(2000, 0);
  });

  it.each([...TAKINGS, OTHER_INCOME])(
    "on %s is in the figure the workbook's Total Sales is checked against, as it is in turnover",
    (account) => {
      const lines = [...driver.lines, saleOn(account, 1)];
      const expected = (of) => diyaGlToScenario(driver.book, of, "taxi").expected;
      const added = profitAndLossOf(lines).B5 - before.B5;
      expect(Math.abs(expected(lines).total_sales - expected(driver.lines).total_sales - added)).toBeLessThanOrEqual(1);
      expect(added === 0).toBe(account === OTHER_INCOME);
    },
  );

  it("reaches the quarterly update as turnover, and is not named as left out", async () => {
    const periodEndDate = "2025-07-05";
    const [period] = (await deriveItsaQuarterlyUpdate(driver.book, driver.lines, { periodEndDate })).periods;
    const more = TAKINGS.filter((account) => account !== BAD_DEBTS).map((account, index) => saleOn(account, index));
    const [withMore] = (await deriveItsaQuarterlyUpdate(driver.book, [...driver.lines, ...more], { periodEndDate })).periods;
    const added = more.reduce((sum, { amount }) => sum + amount, 0);
    expect(withMore.periodIncome.turnover - period.periodIncome.turnover).toBeCloseTo(added, 2);
    expect((withMore.leftOut ?? []).map(({ entryNumber }) => entryNumber).filter((entry) => entry.startsWith("X-"))).toEqual([]);
  });

  it("leaves other business income to the annual submission", async () => {
    const incomeOf = async (lines) => (await deriveItsaAnnualSubmission(driver.book, lines)).adjustments.outstandingBusinessIncome;
    const [given, withGrant] = await Promise.all([
      incomeOf(driver.lines),
      incomeOf([...driver.lines, saleOn(accountOfLongCode("taxi", "investment-grants-received"), 1)]),
    ]);
    expect(withGrant).toBe(given);
  });
});

describeCalc("a sale on every account that the Taxi Driver workbook holds, recalculated by LibreOffice", () => {
  it("gives the same figures as the report", async () => {
    const accounts = [...TAKINGS, OTHER_INCOME];
    const lines = [...driver.lines, ...accounts.map((account, index) => saleOn(account, index))];
    const rates = parseTOML(readFileSync(resolve(ROOT, "app", "data", "se-2025-2026.toml"), "utf8"));
    const meta = parseTOML(readFileSync(resolve(TAXI_DIR, "meta.toml"), "utf8"));
    const template = await generateSpreadsheet(readFileSync(resolve(TAXI_DIR, "taxi-excel.xlsx")), rates, meta.sheets);
    const workbook = await runSpreadsheet(template, cellWrites(diyaGlToScenario(driver.book, lines, "taxi")), standardReads());
    const report = reportOf(lines);
    const months = "CDEFGHIJKLMN".split("");
    for (const cell of ["B5", "B24", "B23", ...months.map((column) => `${column}5`), ...months.map((column) => `${column}24`)]) {
      expect(report[PROFIT_AND_LOSS][cell], cell).toBeCloseTo(workbook[PROFIT_AND_LOSS][cell], 2);
    }
    expect(workbook[PROFIT_AND_LOSS].B5).toBeGreaterThan(profitAndLossOf(driver.lines).B5);
    const checks = checkCompliance(workbook, diyaGlToScenario(driver.book, lines, "taxi").expected, rates, calculateExpectedTax);
    const incomeChecks = checks.filter(({ name }) => ["Total Sales", "Other business income"].includes(name));
    expect(incomeChecks.map(({ name, pass }) => [name, pass])).toEqual([
      ["Total Sales", true],
      ["Other business income", true],
    ]);
  }, 120000);
});
