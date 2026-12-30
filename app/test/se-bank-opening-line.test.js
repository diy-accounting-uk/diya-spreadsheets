// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// The BC lines of a Self Employed book. Dated on or before the first day of
// the period, a BC line is its account's opening balance and goes in A1. On
// any later day it is cash paid into the bank or withdrawn from it, a receipt
// or a payment on a statement row like every other line.
//
// An account that opens overdrawn states its balance on the payment side, in a
// Company book as well, and opens and closes below nil everywhere.

import { describe, it, expect } from "vitest";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";

import { TOOLS, createSession, loadIntoSession } from "../lib/mcp/diya-gl-tools.js";
import { diyaGlToScenario, loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { calculateFromDiyaGl, calculateLinkCells } from "../lib/diya-gl-calculator.js";
import { loadTaxDataForBook, productModule } from "../lib/diya-gl-engine.js";
import { bankBalancesByMonth } from "../lib/book-checks/se.js";
import { runBookChecks } from "../lib/book-checks.js";
import { bankLedgerBalance, bankReconciliation } from "../lib/diya-gl-reconcile.js";
import { changeLineBankCode, changeLinePostingDate } from "../lib/diya-gl-edits.js";
import { cashFlow, dayBook } from "../lib/ledger-reports.js";
import { figureLines, reportWithEntries } from "../lib/figure-lines.js";
import { isSeOpeningBankLine, openingBankBalance, seScenarioFirstDay } from "../lib/opening-bank-line.js";
import { isOpeningBalanceLine } from "../lib/scenario-extractor.js";
import { calculateExpectedTax } from "../lib/tax/income-tax.js";
import { reasonApart } from "../lib/posting-rules.js";
import { outsideTheYear } from "../lib/calculators/se-derivations.js";
import { composeWrites, writerSkips } from "../products/se/writes.js";
import { buildSheetMap, loadSharedStrings, readCellValue } from "../lib/xlsx-parts.js";
import { hasLibreOffice, runSpreadsheet } from "../lib/spreadsheet-runner.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const describeCalc = hasLibreOffice() ? describe : describe.skip;
const shop = loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", "l2"));
const taxData = await loadTaxDataForBook(shop.book);
const withoutBank = shop.lines.filter((line) => line.sourceJournalID !== "bank");

function bankLine(entryNumber, postingDate, debitCreditCode, code, amount, account = "current-account") {
  return {
    entryNumber,
    "sourceJournalID": "bank",
    postingDate,
    "accountMainID": account,
    debitCreditCode,
    amount,
    "documentType": "bank-statement",
    "documentReference": entryNumber,
    "detailComment": entryNumber,
    "taxCode": "OS",
    "taxRate": 0,
    "diya-gl:bankCode": code,
    "diya-gl:bankAccountID": account,
  };
}

const PAID_IN = bankLine("BANKED", "2026-06-10", "D", "BC", 300);
const WITHDRAWN = bankLine("WITHDRAWN", "2026-08-12", "C", "BC", 120);
const bookFrom = (firstDay, lastDay) => ({
  ...shop.book,
  documentInfo: { ...shop.book.documentInfo, periodCoveredStart: new Date(firstDay), periodCoveredEnd: new Date(lastDay) },
});
const bankLinesFrom = (openingDay) => [
  bankLine("OPENING", openingDay, "D", "BC", 1000),
  bankLine("RECEIPT", "2026-05-05", "D", "DR", 200),
  PAID_IN,
  WITHDRAWN,
];
const scenarioOf = (book, lines) => diyaGlToScenario(book, lines, "se");
const cellsOf = (book, lines) => calculateLinkCells(book, lines, "se", taxData, scenarioOf(book, lines));
const periodOf = (book) => ({ start: book.documentInfo.periodCoveredStart, end: book.documentInfo.periodCoveredEnd });

const BALANCES = [
  ["Apr", 1000, 1000],
  ["May", 1000, 1200],
  ["Jun", 1200, 1500],
  ["Jul", 1500, 1500],
  ["Aug", 1500, 1380],
  ["Sep", 1380, 1380],
  ["Oct", 1380, 1380],
  ["Nov", 1380, 1380],
  ["Dec", 1380, 1380],
  ["Jan", 1380, 1380],
  ["Feb", 1380, 1380],
  ["Mar", 1380, 1380],
];

describe.each([
  ["starts on 1 April", "2026-04-01", "2027-03-31", "2026-04-01"],
  ["starts on 6 April", "2026-04-06", "2027-04-05", "2026-04-06"],
  ["starts on 6 April and dates its opening balance 1 April", "2026-04-06", "2027-04-05", "2026-04-01"],
  ["starts on 1 April and dates its opening balance 31 March", "2026-04-01", "2027-03-31", "2026-03-31"],
])("a year that %s", (_, firstDay, lastDay, openingDay) => {
  const book = bookFrom(firstDay, lastDay);
  const bank = bankLinesFrom(openingDay);
  const lines = [...withoutBank, ...bank];

  it("the engine opens April at the opening balance and moves June and August by the later lines", () => {
    const cells = cellsOf(book, lines);
    expect(BALANCES.map(([tab]) => [tab, cells[`Bank.xlsx!${tab}`].A1, cells[`Bank.xlsx!${tab}`].A2])).toEqual(BALANCES);
    expect(cells["Bank.xlsx!Jun"].G1).toBe(300);
    expect(cells["Bank.xlsx!Aug"].U1).toBe(120);
    expect(cells["Bank.xlsx!Apr"].G1).toBe(0);
  });

  it("the book checks hold the same balances and name no bank line", () => {
    const months = bankBalancesByMonth(lines, "current-account", periodOf(book));
    expect(months.slice(0, 12).map((month) => [month.opening, month.closing])).toEqual(BALANCES.map(([, ...pair]) => pair));
    expect(months.at(-1).closing).toBe(1380);
    const named = runBookChecks({ book, lines })
      .results.flatMap((check) => check.offenders)
      .filter((offender) => bank.some((line) => line.entryNumber === offender.entryNumber));
    expect(named).toEqual([]);
  });

  it("the writer puts the opening balance alone in A1 and the later lines on statement rows with their code", () => {
    const { writes, skips } = composeWrites(scenarioOf(book, lines), 2026);
    const tabs = writes["Bank.xlsx"];
    expect(Object.entries(tabs).filter(([, cells]) => "A1" in cells)).toEqual([["Apr", { A1: 1000 }]]);
    expect([tabs.Jun.E6, tabs.Jun.F6]).toEqual(["BC", 300]);
    expect([tabs.Aug.S6, tabs.Aug.T6]).toEqual(["BC", 120]);
    expect(skips).toEqual([]);
  });

  it("the reconciliation keeps the later lines as open items and leaves the opening balance out", () => {
    const { ledgerBalance, openItems } = bankReconciliation(book, lines, { account: "current-account", date: "2026-08-31" });
    expect(ledgerBalance).toBe(1380);
    expect(openItems.map((item) => [item.entryNumber, item.amount])).toEqual([
      ["RECEIPT", 200],
      ["BANKED", 300],
      ["WITHDRAWN", -120],
    ]);
    expect(bankLedgerBalance(book, lines, "current-account", "2026-06-30")).toBe(1500);
  });

  it("the later lines leave the profit as it is", () => {
    const profitOf = (from) =>
      reportWithEntries(optionsOf(from)).values.filter((entry) => entry.key.startsWith("section/profit-loss-account/"));
    const optionsOf = (from) => ({ book, lines: from, product: "se", productMod: productModule("se"), taxData });
    const figures = (from) => profitOf(from).map(({ key, value }) => [key, value]);
    const withoutTransfers = lines.filter((line) => line !== PAID_IN && line !== WITHDRAWN);
    expect(figures(lines)).toEqual(figures(withoutTransfers));

    const behind = figureLines(optionsOf(lines));
    for (const { key } of profitOf(lines)) {
      const rows = behind(key)?.rows ?? [];
      expect(rows.filter((row) => ["OPENING", "BANKED", "WITHDRAWN"].includes(row.entryNumber))).toEqual([]);
    }
  });

  it("the edits keep the opening balance on its day and under its code, and move a later line", () => {
    const later = { entryNumber: "BANKED", newPostingDate: "2026-07-01" };
    const opening = { entryNumber: "OPENING", newPostingDate: "2026-07-01" };
    expect(changeLinePostingDate(book, lines, later).find((line) => line.entryNumber === "BANKED").postingDate).toBe("2026-07-01");
    expect(() => changeLinePostingDate(book, lines, opening)).toThrow("it is an opening bank balance line");
    const recode = (entryNumber) => changeLineBankCode(book, lines, { entryNumber, debitCreditCode: "D", bankCode: "X" });
    expect(recode("BANKED").find((line) => line.entryNumber === "BANKED")["diya-gl:bankCode"]).toBe("X");
    expect(() => recode("OPENING")).toThrow("it is an opening bank balance line");
  });

  it("the posting rules set the opening balance apart and no later line", () => {
    expect(bank.map((line) => reasonApart(book, line, lines))).toEqual([
      "The bank account's opening balance",
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("an opening balance on the first day", () => {
  const book = bookFrom("2026-04-06", "2027-04-05");
  const lines = [...withoutBank, ...bankLinesFrom("2026-04-06")];

  it("opens the cash flow and is no receipt of April", () => {
    const flow = cashFlow(book, lines, { bankAccountID: "current-account" });
    expect(flow.openingBalance).toBe(1000);
    expect(flow.months[0].receipts).toBe(0);
    expect(flow.closingBalance).toBe(1380);
  });

  it("stays a receipt row of the cash book", () => {
    const { rows } = dayBook(book, lines, "bank", { bankAccountID: "current-account" });
    expect(rows.map((row) => [row.entryNumber, row.receipt, row.payment])).toContainEqual(["OPENING", 1000, 0]);
  });

  it("adds a second opening line to the first in A1, as the engine does", () => {
    const two = [...lines, bankLine("SECOND", "2026-04-06", "D", "BC", 50)];
    expect(cellsOf(book, two)["Bank.xlsx!Apr"].A1).toBe(1050);
    expect(composeWrites(scenarioOf(book, two), 2026).writes["Bank.xlsx"].Apr.A1).toBe(1050);
  });
});

describe("the day that parts an opening balance from a transfer", () => {
  it.each([
    ["2026-04-05", true],
    ["2026-04-06", true],
    ["2026-04-07", false],
  ])("a BC line dated %s in a year from 6 April opens the account: %s", (day, opens) => {
    expect(isSeOpeningBankLine("BC", day, "2026-04-06")).toBe(opens);
    expect(isSeOpeningBankLine("BC", new Date(day), new Date("2026-04-06"))).toBe(opens);
    expect(isSeOpeningBankLine("X", day, "2026-04-06")).toBe(false);
  });

  it.each([
    ["2025-04-01", "2025-04-06"],
    ["2026-02-10", "2025-04-06"],
  ])("a scenario with no period whose first posting is %s opens on %s", (date, firstDay) => {
    expect(seScenarioFirstDay({ bank: { apr: [{ date, code: "BC", amount: 1 }] } })).toBe(firstDay);
  });

  it("an update of HMRC names a later BC line outside its year, and no opening balance", () => {
    const year = { from: "2026-04-06", to: "2027-04-05", bookStart: "2026-04-06", bookEnd: "2027-04-05" };
    const outside = [bankLine("OPENING", "2026-04-01", "D", "BC", 1000), bankLine("LATE", "2027-04-10", "D", "BC", 10)];
    expect(outsideTheYear(outside, year).map((line) => line.entryNumber)).toEqual(["LATE"]);
  });
});

describe("a later BC line on the cash account", () => {
  const book = bookFrom("2026-04-06", "2027-04-05");
  const line = bankLine("TILL", "2026-06-10", "D", "BC", 40, "cash-account");
  const lines = [...withoutBank, bankLine("FLOAT", "2026-04-06", "D", "BC", 150, "cash-account"), line];

  it("is named by the writer and the book checks as a line no column takes", () => {
    const scenario = scenarioOf(book, lines);
    expect(composeWrites(scenario, 2026).writes["Cash.xlsx"].Apr.A1).toBe(150);
    expect(writerSkips(scenario)).toEqual([
      { kind: "bank", date: line.postingDate, code: "BC", amount: 40, why: "Cash.xlsx analyses no receipt under this code" },
    ]);
    const check = runBookChecks({ book, lines }).results.find((one) => one.id === "book-bank-code-analysed");
    expect(check.offenders.map((offender) => offender.entryNumber)).toEqual(["TILL"]);
  });
});

const COMPANY_SHOP = loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", "l5"));
const OVERDRAWN_ACCOUNTS = [
  ["Bank.xlsx", "current-account", "se", shop],
  ["Cash.xlsx", "cash-account", "se", shop],
  ["Currentaccount.xlsx", "current-account", "ltd", COMPANY_SHOP],
  ["Cashaccount.xlsx", "cash-account", "ltd", COMPANY_SHOP],
];

// The account opens 500 overdrawn and takes one receipt of 200. A Company's
// opening journal states the same balance as its bank line.
function overdrawnLines(source, account) {
  const kept = source.lines
    .filter((line) => line.sourceJournalID !== "bank")
    .map((line) => (isOpeningBalanceLine(line) && line.accountMainID === account ? { ...line, debitCreditCode: "C", amount: 500 } : line));
  return [
    ...kept,
    bankLine("OVERDRAWN", "2026-04-01", "C", "BC", 500, account),
    bankLine("RECEIPT", "2026-05-05", "D", "DR", 200, account),
  ];
}

async function savedWorkbook(book, lines, file) {
  const session = createSession();
  loadIntoSession(session, book, lines);
  const saved = await TOOLS.save_workbook.handler(session, { format: "zip" });
  const outer = await JSZip.loadAsync(Buffer.from(saved.base64, "base64"));
  return outer.file(Object.keys(outer.files).find((entry) => entry.split("/").at(-1) === file)).async("nodebuffer");
}

describe.each(OVERDRAWN_ACCOUNTS)("%s, which opens overdrawn", (file, account, product, source) => {
  const { book } = source;
  const lines = overdrawnLines(source, account);

  it("closes at its receipts less the overdraft in the engine, the book checks, the cash book, the cash flow and the reconciliation", async () => {
    const scenario = diyaGlToScenario(book, lines, product);
    const rates = await loadTaxDataForBook(book);
    expect(calculateLinkCells(book, lines, product, rates, scenario)[`${file}!Mar`].A2).toBe(-300);
    const months = bankBalancesByMonth(lines, account, periodOf(book), { product });
    expect([months[0].opening, months.at(-1).closing]).toEqual([-500, -300]);
    expect(dayBook(book, lines, "bank", { bankAccountID: account }).accounts.map((one) => one.closingBalance)).toEqual([-300]);
    const flow = cashFlow(book, lines, { bankAccountID: account });
    expect([flow.openingBalance, flow.closingBalance]).toEqual([-500, -300]);
    expect(bankLedgerBalance(book, lines, account, "2027-03-31")).toBe(-300);
  });

  it("passes the reconciliation's check of its closing balance, which fails once that balance changes sign", async () => {
    const scenario = diyaGlToScenario(book, lines, product);
    const rates = await loadTaxDataForBook(book);
    const results = calculateFromDiyaGl(book, lines, product, rates, scenario);
    const closingCheck = (cells) =>
      productModule(product)
        .checkCompliance(cells, { ...scenario, ...scenario.expected }, rates, calculateExpectedTax)
        .find(({ name }) => name.startsWith(file) && name.includes("closing balance"));
    expect(closingCheck(results)).toMatchObject({ actual: -300, expected: -300, pass: true });
    const turned = { ...results, [`${file}!Mar`]: { ...results[`${file}!Mar`], A2: 300 } };
    expect(closingCheck(turned).pass).toBe(false);
  });

  it("is written overdrawn in A1", () => {
    const { cellWrites } = productModule(product);
    expect(cellWrites(diyaGlToScenario(book, lines, product), 2026, 3)[file].Apr.A1).toBe(-500);
  });
});

describe("a year that closes overdrawn", () => {
  it.each(OVERDRAWN_ACCOUNTS)("%s opens the next year on the same overdraft", async (file, account, product, source) => {
    const spent = bankLine("SPENT", "2027-03-20", "C", product === "se" ? "W" : "DL", 90000, account);
    const lines = [...source.lines, spent];
    const closing = bankLedgerBalance(source.book, lines, account, "2027-03-31");
    expect(closing).toBeLessThan(0);
    const rolled = await TOOLS.roll_forward.handler(createSession(), { book: source.book, lines });
    expect(rolled.lines.filter((line) => line.sourceJournalID === "bank" && line.accountMainID === account)).toMatchObject([
      { debitCreditCode: "C", amount: -closing },
    ]);
    expect(rolled.rollChecks.filter((check) => check.result !== "pass")).toEqual([]);
    const nextTaxData = await loadTaxDataForBook(rolled.book);
    const cells = calculateLinkCells(rolled.book, rolled.lines, product, nextTaxData, diyaGlToScenario(rolled.book, rolled.lines, product));
    expect(cells[`${file}!Mar`]).toMatchObject({ A1: closing, A2: closing });
  });
});

describe("the balance an opening entry states", () => {
  it.each([
    [{ amount: 500, direction: "in" }, 500],
    [{ amount: 500, direction: "out" }, -500],
    [{ amount: 500, debitCreditCode: "D" }, 500],
    [{ amount: 500, debitCreditCode: "C" }, -500],
    [{ amount: 500 }, 500],
  ])("%o opens at %d", (entry, balance) => {
    expect(openingBankBalance(entry)).toBe(balance);
  });
});

describeCalc("the written workbook, recalculated", () => {
  it.each(OVERDRAWN_ACCOUNTS)(
    "%s opens overdrawn and closes at its receipts less the overdraft",
    async (file, account, _product, source) => {
      const workbook = await savedWorkbook(source.book, overdrawnLines(source, account), file);
      const results = await runSpreadsheet(workbook, {}, { Apr: ["A1"], Mar: ["A2"] });
      expect(results.Apr.A1).toBeCloseTo(-500, 2);
      expect(results.Mar.A2).toBeCloseTo(-300, 2);
    },
    600000,
  );

  it("closes each month at the engine's balance", async () => {
    const book = bookFrom("2026-04-06", "2027-04-05");
    const bank = await savedWorkbook(book, [...withoutBank, ...bankLinesFrom("2026-04-06")], "Bank.xlsx");
    const zip = await JSZip.loadAsync(bank);
    const april = await zip.file((await buildSheetMap(zip)).get("Apr")).async("string");
    expect(readCellValue(april, "A1", await loadSharedStrings(zip))).toBe(1000);
    const results = await runSpreadsheet(bank, {}, Object.fromEntries(BALANCES.map(([tab]) => [tab, ["A1", "A2"]])));
    for (const [tab, opening, closing] of BALANCES) {
      expect(results[tab].A1).toBeCloseTo(opening, 2);
      expect(results[tab].A2).toBeCloseTo(closing, 2);
    }
  }, 600000);
});
