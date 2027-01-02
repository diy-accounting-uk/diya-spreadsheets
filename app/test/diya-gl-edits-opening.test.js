// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// diya-gl-edits-opening.test.js — setOpeningBalances sets the balances a
// person names in every place that holds them, leaves the others to the byte,
// reaches the cells of the workbook that the year starts from, and goes back
// whole with an undo.

import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { editBookDirectory } from "../bin/edit.js";
import { calculateLtdTrialBalance } from "../lib/calculators/ltd.js";
import {
  differenceInReserves,
  differenceInReservesInWords,
  digitsTurnedRoundInWords,
  openingBalanceDifference,
  openingDifferenceInWords,
  setOpeningBalances,
} from "../lib/diya-gl-edits-opening.js";
import { validateLines } from "../lib/diya-gl-schema.js";
import { setOpeningBalances as ofThePage } from "../lib/diya-gl-engine.js";
import { readBookSource, writeBookJson } from "../lib/diya-gl-interchange.js";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { diyaGlToScenario, extractTaxDataFromBook, loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { HISTORY_FIELD } from "../lib/diya-gl-history.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { bankLedgerBalance } from "../lib/diya-gl-reconcile.js";
import { createSession, EDIT_NAMES, loadIntoSession, runEdit, TOOLS } from "../lib/mcp/diya-gl-tools.js";
import { isOpeningBankLine } from "../lib/opening-bank-line.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { buildOpeningBalance, toV2OpeningBalances } from "../lib/scenario-extractor.js";
import { sheetCells } from "../lib/workbook-recalc.js";
import { zipOfWorkbooks } from "./helpers/second-copies.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXAMPLES = resolve(ROOT, "examples");
const example = (...path) => loadDiyaGlData(resolve(EXAMPLES, ...path));
const TIMEOUT = 120000;

const WHO = { by: "Sam Ledger", via: "test" };
const reason = "The bank letter shows another figure";
const edited = ({ book, lines }, balances) => runEdit("setOpeningBalances", book, lines, { balances }, { ...WHO, reason });
const journalOf = ({ lines }) => toV2OpeningBalances(buildOpeningBalance(lines));
const withoutHistory = ({ [HISTORY_FIELD]: _history, ...book }) => book;
const asSaved = ({ book, lines }) => [canonicalBookToml(withoutHistory(book)), canonicalLinesJsonl(lines, book)];

async function cellsOf({ book, lines }) {
  const { files } = await saveWorkbookFiles(book, lines);
  const workbooks = Object.fromEntries(files.map(({ name, bytes }) => [name, bytes]));
  return async (file, cell) => (await sheetCells(workbooks[file] ?? files[0].bytes)).get(cell)?.value;
}

describe("the opening balances of a Company", () => {
  const company = example("cheese-shop", "l7");

  it("are set in the table, the opening journal and the bank's opening line, and the others stay to the byte", () => {
    const after = edited(company, { bankAccounts: { "current-account": 18565.73 }, retainedEarnings: 19378.36 });

    expect(after.book.openingBalances).toEqual({
      ...company.book.openingBalances,
      retainedEarnings: 19378.36,
      bankAccounts: { ...company.book.openingBalances.bankAccounts, "current-account": 18565.73 },
    });
    expect(journalOf(after)).toEqual({
      ...journalOf(company),
      retainedEarnings: 19378.36,
      bankAccounts: { ...journalOf(company).bankAccounts, "current-account": 18565.73 },
    });
    const changed = after.lines.filter((line, at) => JSON.stringify(line) !== JSON.stringify(company.lines[at]));
    expect(after.lines).toHaveLength(company.lines.length);
    expect(changed.map(({ sourceJournalID, accountMainID, amount }) => [sourceJournalID, accountMainID, amount]).sort()).toEqual([
      ["bank", "current-account", 18565.73],
      ["journal", "current-account", 18565.73],
      ["journal", "retained-earnings", 19378.36],
    ]);
    expect(bankLedgerBalance(after.book, after.lines, "current-account", "2026-04-01")).toBeCloseTo(
      bankLedgerBalance(company.book, company.lines, "current-account", "2026-04-01") + 500,
      2,
    );
  });

  it("are refused when the debits and the credits differ, with the difference", () => {
    expect(() => edited(company, { directorsLoan: 1250.3 })).toThrow(
      /refuses balances that are £1,250\.30 out: the debits come to £[\d,]+\.\d\d and the credits to £[\d,]+\.\d\d/,
    );
  });

  it("put right a book whose own balances differ", () => {
    const out = {
      ...company,
      lines: company.lines.map((line) =>
        line.sourceJournalID === "journal" && line.accountMainID === "retained-earnings" ? { ...line, amount: 18878 } : line,
      ),
    };
    expect(journalOf(edited(out, { retainedEarnings: 18878.36 }))).toEqual(journalOf(company));
  });

  it("take a new account, which the book then declares, and a balance below nil on the other side", () => {
    const after = edited(company, {
      longTermDebtors: 500,
      directorsLoan: -300,
      bankAccounts: { "credit-card-account": -800 },
    });
    expect(after.book.accounts.bank["credit-card-account"]).toMatchObject({
      accountMainDescription: "Credit card account",
      accountType: "bank",
    });
    const added = after.lines.slice(company.lines.length);
    expect(
      added.map(({ sourceJournalID, accountMainID, debitCreditCode, amount }) => [sourceJournalID, accountMainID, debitCreditCode, amount]),
    ).toEqual([
      ["journal", "long-term-debtors", "D", 500],
      ["journal", "directors-loan-account", "D", 300],
      ["journal", "credit-card-account", "C", 800],
      ["bank", "credit-card-account", "C", 800],
    ]);
    expect(new Set(after.lines.map((line) => line.entryNumber)).size).toBe(after.lines.length);
    expect(added.every((line) => line.enteredBy === WHO.by)).toBe(true);
    expect(isOpeningBankLine(after.book, added.at(-1))).toBe(true);
  });

  it("leave the trial balance at nil", () => {
    const after = edited(company, { bankAccounts: { "savings-account": -250 }, longTermDebtors: 250 });
    const scenario = diyaGlToScenario(after.book, after.lines, "ltd");
    const { trialBalance } = calculateLtdTrialBalance(after.book, after.lines, extractTaxDataFromBook(after.book, "ltd"), scenario);
    expect(Math.round(trialBalance.EJ91 * 100) + 0).toBe(0);
  });

  it("drop a balance set to nil from every place", () => {
    const { stock, retainedEarnings } = company.book.openingBalances;
    const after = edited(company, { stock: 0, retainedEarnings: retainedEarnings - stock });
    expect(after.book.openingBalances).not.toHaveProperty("stock");
    expect(after.book.stock.openingValue).toBe(0);
    expect(journalOf(after)).not.toHaveProperty("stock");
  });

  it("keep the cost of an asset apart from its depreciation", () => {
    const after = edited(company, { fixedAssetCost: { plantMachinery: 1500 }, fixedAssetDepreciation: { plantMachinery: 900 } });
    expect(journalOf(after).fixedAssetCost).toEqual({ ...journalOf(company).fixedAssetCost, plantMachinery: 1500 });
    expect(journalOf(after).fixedAssetDepreciation).toEqual({ ...journalOf(company).fixedAssetDepreciation, plantMachinery: 900 });
  });

  it("start in a new book, and the ones that a table states with no journal go in with them", () => {
    const fresh = { lines: [], book: buildNewBook({ product: "ltd", businessName: "Larch Joinery Ltd", yearEnd: "2027-03-31" }) };
    const started = edited(fresh, { shareCapital: 100, bankAccounts: { "current-account": 100 } });
    expect(journalOf(started)).toEqual({ shareCapital: 100, bankAccounts: { "current-account": 100 } });

    const stated = { book: started.book, lines: fresh.lines };
    expect(journalOf(edited(stated, { stock: 40, retainedEarnings: 40 }))).toEqual({
      stock: 40,
      shareCapital: 100,
      retainedEarnings: 40,
      bankAccounts: { "current-account": 100 },
    });
  });

  it("are refused by name for a balance or an account it does not take, a figure that is none and a part of a penny", () => {
    expect(() => edited(company, { goodwill: 10 })).toThrow('has no opening balance "goodwill". This book takes ');
    expect(() => edited(company, { bankAccounts: { 1200: 10 } })).toThrow("1200 is current-account now.");
    expect(() => edited(company, { stock: "10" })).toThrow('expects stock as a number, got "10"');
    expect(() => edited(company, { stock: 10.005 })).toThrow("expects stock in pounds and pence");
    expect(() => edited(company, {})).toThrow("expects one balance or more");
    expect(() => edited(company, { stock: -10, retainedEarnings: 11068.36 })).toThrow("would leave the book invalid");
  });

  it("need a reason, and stay as they are in a closed period", () => {
    const { book, lines } = company;
    expect(() => setOpeningBalances(book, lines, { balances: { stock: 1 } })).toThrow("needs a reason");
    const closed = runEdit(
      "closePeriod",
      book,
      lines,
      { periodStart: "2026-04-01", periodEnd: "2026-04-30", closedDate: "2026-05-04", reason: "Agreed" },
      WHO,
    );
    expect(() => edited(closed, { retainedEarnings: 1 })).toThrow("reopen it with reopenPeriod first");
  });

  it("are one event of the history with its reason, and an undo puts the book back to the byte", () => {
    const after = edited(company, { longTermDebtors: 500, directorsLoan: 500, stock: 0, tradeCreditors: 3700 - 7800 });
    const [event] = after.book[HISTORY_FIELD].slice(-1);
    expect(event).toMatchObject({ op: "setOpeningBalances", by: WHO.by, reason });
    const undone = runEdit("undoLastChange", after.book, after.lines, {}, WHO);
    expect(asSaved(undone)).toEqual(asSaved(company));
  });

  it(
    "are in their OpenAccounts cells and in A1 of the bank's first month, and read back from there",
    async () => {
      const after = edited(company, {
        longTermDebtors: 640,
        directorsLoan: 1140,
        shareCapital: 200,
        retainedEarnings: 19278.36,
        bankAccounts: { "current-account": 17565.73, "savings-account": 1500 },
      });
      const cell = await cellsOf(after);
      for (const [at, figure] of Object.entries({ E28: 640, E30: 1140, E33: 200, E34: 19278.36, G18: 17565.73, H18: 1500, J18: 150 })) {
        expect(await cell("Financialaccounts.xlsx", `OpenAccounts!${at}`), at).toBe(figure);
      }
      expect(await cell("Currentaccount.xlsx", "Apr!A1")).toBe(17565.73);
      expect(await cell("Savingaccount.xlsx", "Apr!A1")).toBe(1500);
    },
    TIMEOUT,
  );
});

describe("opening balances that do not balance", () => {
  const company = example("cheese-shop", "l7");
  const reserves = company.lines.find((line) => line.sourceJournalID === "journal" && line.accountMainID === "retained-earnings");
  const outBy = (pounds) => ({
    ...company,
    lines: company.lines.map((line) => (line === reserves ? { ...line, amount: Math.round((line.amount - pounds) * 100) / 100 } : line)),
  });

  it("are said with the difference and the two sides, as the workbook's own check gives them", () => {
    const { book, lines } = outBy(0.3);
    const out = openingBalanceDifference(book, lines);
    expect(out).toEqual({ difference: 0.3, assetsLessDebts: 18978.36, capitalAndReserves: 18978.06 });
    expect(openingDifferenceInWords(out)).toBe(
      "Your opening balances are 30p out: assets less debts come to £18,978.36, share capital and reserves to £18,978.06. Assets less debts are the larger side.",
    );
    const reservesOver = outBy(-0.3);
    expect(openingDifferenceInWords(openingBalanceDifference(reservesOver.book, reservesOver.lines))).toMatch(
      /Share capital and reserves are the larger side\.$/,
    );
    expect(openingBalanceDifference(company.book, company.lines)).toBeNull();
    const shop = example("cheese-shop", "l3");
    expect(openingBalanceDifference(shop.book, shop.lines)).toBeNull();
  });

  it.each([
    [-0.09, true],
    [450, true],
    [0.3, false],
    [1250, false],
  ])("are first looked for in two digits turned round where they divide by 9p, %s out", (pounds, divides) => {
    const { book, lines } = outBy(pounds);
    const words = digitsTurnedRoundInWords(openingBalanceDifference(book, lines));
    expect(words).toBe(
      divides
        ? "A difference that divides by 9p often comes from two digits turned round, such as 54 typed for 45. Look for that first."
        : "",
    );
  });

  it("are put in the retained earnings, or taken off them where the reserves are the larger side", () => {
    const wordsOf = (pounds) => {
      const { book, lines } = outBy(pounds);
      return differenceInReservesInWords(openingBalanceDifference(book, lines));
    };
    expect(wordsOf(0.3)).toBe("Put 30p in retained earnings");
    expect(wordsOf(-0.09)).toBe("Take 9p off retained earnings");
  });

  it("take one correction at a time, and say what is still out, while a book that balances refuses to be put out", () => {
    const { tradeDebtors, tradeCreditors } = journalOf(company);
    const twoWrong = {
      ...company,
      lines: company.lines.map((line) => {
        if (line.sourceJournalID !== "journal") return line;
        if (line.accountMainID === "trade-debtors") return { ...line, amount: line.amount + 450 };
        if (line.accountMainID === "trade-creditors") return { ...line, amount: line.amount + 20 };
        return line;
      }),
    };
    expect(openingBalanceDifference(twoWrong.book, twoWrong.lines).difference).toBe(430);
    const one = edited(twoWrong, { tradeDebtors });
    expect(openingBalanceDifference(one.book, one.lines).difference).toBe(-20);
    const both = edited(one, { tradeCreditors });
    expect(openingBalanceDifference(both.book, both.lines)).toBeNull();
    expect(journalOf(both)).toEqual(journalOf(company));
    expect(() => edited(both, { tradeCreditors: tradeCreditors + 20 })).toThrow("balances that are £20.00 out");
  });

  it.each([0.3, -4.99, 1250])("go to the retained earnings when the person says so, %s out", (pounds) => {
    const state = outBy(pounds);
    const balances = differenceInReserves(state.lines, openingBalanceDifference(state.book, state.lines));
    const settled = edited(state, balances);
    expect(openingBalanceDifference(settled.book, settled.lines)).toBeNull();
    expect(journalOf(settled)).toEqual(journalOf(company));
    expect(settled.book[HISTORY_FIELD].at(-1).reason).toBe(reason);
  });

  it(
    "open from a workbook, and the book saves and opens again with them",
    async () => {
      const { book, lines } = outBy(0.3);
      const { files } = await saveWorkbookFiles(book, lines);
      const zipped = await zipOfWorkbooks(Object.fromEntries(files.map(({ name, bytes }) => [name, bytes])));
      const read = await readBookSource(zipped, "package.zip", { products: PRODUCTS });
      expect(read.openingBalances.difference).toBe(0.3);
      const again = await readBookSource(Buffer.from(writeBookJson(read.book, read.lines)), "book.json");
      expect(openingBalanceDifference(again.book, again.lines).difference).toBe(0.3);
    },
    TIMEOUT,
  );

  it("are said in words by the commands and the assistant, for a saved book as for a workbook", async () => {
    const state = outBy(-0.09);
    const words =
      /Your opening balances are 9p out: assets less debts come to £18,978\.36, share capital and reserves to £18,978\.45\. Share capital and reserves are the larger side\. A difference that divides by 9p .* Look for that first\.$/m;
    const folder = mkdtempSync(join(tmpdir(), "opening-out-"));
    const path = join(folder, "book.json");
    writeFileSync(path, writeBookJson(state.book, state.lines));
    const run = (...args) => spawnSync("node", args, { cwd: ROOT, encoding: "utf8" });
    const read = run("app/bin/export.js", "--file", path, "--output-dir", join(folder, "out"));
    expect(read.status).toBe(0);
    expect(read.stderr).toMatch(words);
    expect(read.stderr).not.toContain("Your workbook");

    const session = createSession();
    const opened = await TOOLS.extract_book.handler(session, { path });
    expect(opened.openingBalances).toMatchObject({ difference: -0.09 });
    expect(opened.openingBalances.summary).toMatch(words);
    const { retainedEarnings } = journalOf(state);
    const change = (amount) => ({ edit: "setOpeningBalances", params: { balances: { retainedEarnings: amount } }, reason });
    const half = await TOOLS.edit_lines.handler(session, { edits: [change(retainedEarnings - 0.05)] });
    expect(half.openingBalances.summary).toContain("Your opening balances are 4p out");
    const whole = await TOOLS.edit_lines.handler(session, { edits: [change(retainedEarnings - 0.09)] });
    expect(whole).not.toHaveProperty("openingBalances");

    const corrected = (amount) =>
      run(
        ...["app/bin/edit.js", join(folder, "out"), "--edit", "setOpeningBalances", "--by", WHO.by, "--reason", reason],
        ...["--params", JSON.stringify({ balances: { retainedEarnings: amount } })],
      );
    expect(corrected(retainedEarnings - 0.05).stderr).toContain("Your opening balances are 4p out");
    expect(corrected(retainedEarnings - 0.09)).toMatchObject({ status: 0, stderr: "" });
    rmSync(folder, { recursive: true });
  }, 120000);

  it("leave every other journal entry to balance", () => {
    const [debit] = example("brickwork-pro-accruals", "ltd").lines.filter(
      (line) => line.sourceJournalID === "journal" && !line.documentReference.startsWith("OB-"),
    );
    const { book, lines } = example("brickwork-pro-accruals", "ltd");
    const torn = lines.map((line) => (line.entryNumber === debit.entryNumber ? { ...line, amount: line.amount + 1 } : line));
    expect(validateLines(torn, book).errors.join()).toContain("does not balance");
  });
});

describe("the opening balances of a Self Employed book", () => {
  const shop = example("cheese-shop", "l3");

  it(
    "are its bank accounts and its stock, and reach A1 of April and the opening count",
    async () => {
      const after = edited(shop, { bankAccounts: { "current-account": -120.5 }, stock: 5000 });
      expect(after.lines).toHaveLength(shop.lines.length);
      expect(after.book.openingBalances).toMatchObject({ stock: 5000, tradeDebtors: shop.book.openingBalances.tradeDebtors });
      const cell = await cellsOf(after);
      expect(await cell("Bank.xlsx", "Apr!A1")).toBe(-120.5);
      expect(await cell("Cash.xlsx", "Apr!A1")).toBe(150);
      expect(await cell("Financialaccounts.xlsx", "StockControl!AB6")).toBe(5000);
      expect(asSaved(runEdit("undoLastChange", after.book, after.lines, {}, WHO))).toEqual(asSaved(shop));
    },
    TIMEOUT,
  );

  it("have no share capital", () => {
    expect(() => edited(shop, { shareCapital: 1 })).toThrow(
      "This book takes bankAccounts.current-account, bankAccounts.cash-account, stock.",
    );
  });
});

describe("the opening balances of the two single workbooks", () => {
  it(
    "are what customers and suppliers were owed in a Basic Sole Trader book",
    async () => {
      const trader = example("brickwork-pro", "bst-nonvat");
      const after = edited(trader, { tradeDebtors: 6650, tradeCreditors: 1490.25 });
      expect(after.lines).toEqual(trader.lines);
      const cell = await cellsOf(after);
      expect(await cell(undefined, "Debtors & Creditors!C3")).toBe(6650);
      expect(await cell(undefined, "Debtors & Creditors!F3")).toBe(1490.25);
    },
    TIMEOUT,
  );

  it("are none in a Taxi Driver book", () => {
    expect(() => edited(example("basic-taxi-driver", "taxi"), { tradeDebtors: 1 })).toThrow(
      "a Taxi Driver book: it has no opening balances",
    );
  });
});

describe("the edit", () => {
  let dir;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "opening-"));
    for (const file of ["book.toml", "lines.jsonl"]) cpSync(resolve(EXAMPLES, "cheese-shop", "l7", file), join(dir, file));
    return () => rmSync(dir, { recursive: true });
  });
  const params = { balances: { longTermDebtors: 500, retainedEarnings: 19378.36 } };

  it("is the same function on the page, in the tools and on the command line", async () => {
    expect(ofThePage).toBe(setOpeningBalances);
    expect(EDIT_NAMES).toContain("setOpeningBalances");

    const { book, lines } = example("cheese-shop", "l7");
    const session = createSession();
    loadIntoSession(session, book, lines);
    await TOOLS.edit_lines.handler(session, { edits: [{ edit: "setOpeningBalances", params, reason }] });
    expect(session.book.openingBalances).toMatchObject(params.balances);

    editBookDirectory({ data: dir, edit: "setOpeningBalances", params, by: WHO.by, reason });
    const written = loadDiyaGlData(dir);
    expect(journalOf(written)).toEqual(journalOf(session));
    expect(readFileSync(join(dir, "book.toml"), "utf8")).toContain(reason);
  });

  it(
    "is read back from the workbook it is written to",
    async () => {
      const { book, lines } = edited(example("cheese-shop", "l7"), params.balances);
      const { files } = await saveWorkbookFiles(book, lines);
      const zipped = await zipOfWorkbooks(Object.fromEntries(files.map(({ name, bytes }) => [name, bytes])));
      const read = await readBookSource(zipped, "package.zip", { products: PRODUCTS });
      expect(read.book.openingBalances).toEqual(book.openingBalances);
    },
    TIMEOUT,
  );
});
