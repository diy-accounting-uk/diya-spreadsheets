// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// entry-order.test.js — a figure is the same whatever order the lines come in.

import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { longCodeOf } from "../lib/account-codes.js";
import { inEntryOrder, scenarioInEntryOrder } from "../lib/calculators/entry-order.js";
import {
  deriveCompanyTax,
  deriveItsaAnnualSubmission,
  deriveItsaQuarterlyUpdate,
  deriveUkPropertyPeriod,
  deriveVatReturn,
} from "../lib/derivations/index.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { diyaGlToScenario, extractTaxDataFromBook, loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";

const EXAMPLES = resolve(process.cwd(), "examples");
const PRODUCTS = ["bst", "taxi", "se", "ltd"];
const SHUFFLES = 3;

function shuffler(seed) {
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  return (items) => {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index--) {
      const other = Math.floor(next() * (index + 1));
      [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
    }
    return shuffled;
  };
}

function newLine(entryNumber, sourceJournalID, accountMainID, amount, postingDate, more) {
  return {
    entryNumber,
    sourceJournalID,
    postingDate,
    accountMainID,
    amount,
    documentType: "invoice",
    documentReference: entryNumber,
    detailComment: "X",
    taxCode: "OS",
    taxRate: 0,
    ...more,
  };
}

const newBook = (options) => buildNewBook({ businessName: "Order Trading", yearEnd: "2026-03-31", ...options });

function everyOrder(items) {
  if (items.length < 2) return [items];
  return items.flatMap((item, index) => everyOrder(items.toSpliced(index, 1)).map((rest) => [item, ...rest]));
}

describe("inEntryOrder", () => {
  const record = (entryNumber, postingDate, amount) => ({ entryNumber, postingDate, amount });

  it("goes by date, then by entry number, and leaves the array it is given alone", () => {
    const given = [record("B", "2025-05-02", 1), record("C", "2025-05-01", 2), record("A", "2025-05-02", 3)];
    expect(inEntryOrder(given).map(({ entryNumber }) => entryNumber)).toEqual(["C", "A", "B"]);
    expect(given.map(({ entryNumber }) => entryNumber)).toEqual(["B", "C", "A"]);
  });

  it("gives lines of one day with one entry number, or none, one order", () => {
    const given = [record("A", "2025-05-01", 3), record("A", "2025-05-01", 1), record(undefined, "2025-05-01", 2)];
    const orders = everyOrder(given).map((order) => JSON.stringify(inEntryOrder(order)));
    expect(new Set(orders).size).toBe(1);
  });

  it("opens a scenario's journal with its first month", () => {
    const scenario = {
      stock: { opening: 1 },
      sales: { jun: [{ date: "2025-06-01" }], may: [{ date: "2025-05-09" }, { date: "2025-05-01" }] },
    };
    const ordered = scenarioInEntryOrder(scenario);
    expect(Object.keys(ordered.sales)).toEqual(["may", "jun"]);
    expect(ordered.sales.may.map(({ date }) => date)).toEqual(["2025-05-01", "2025-05-09"]);
    expect(ordered.stock).toBe(scenario.stock);
  });
});

describe("box 1 of a quarter whose VAT stands on half a penny", () => {
  const STANDARD = { taxCode: "S", taxRate: 0.2 };
  const boxesOf = async (product, lines) =>
    (await deriveVatReturn(newBook({ product, vatRegistered: true }), lines, { periodEnd: "2025-06-30" })).hmrc;

  it.each([
    ["se", [357.03, 176.52, 249.72], []],
    ["ltd", [253.63, 22.05, 135.95], []],
    ["se", [516.77, 15.27, 478.57], [100]],
  ])("is one figure for every order of a day's sales (%s %j, zero rated %j)", async (product, standard, zeroRated) => {
    const sales = longCodeOf(product, "4000");
    const lines = [
      ...standard.map((amount, index) => newLine(`S-${index + 1}`, "sales", sales, amount, "2025-05-01", STANDARD)),
      ...zeroRated.map((amount, index) => newLine(`Z-${index + 1}`, "sales", sales, amount, "2025-05-01", { taxCode: "Z" })),
    ];
    const answers = await Promise.all(everyOrder(lines).map((order) => boxesOf(product, order)));
    expect(new Set(answers.map((boxes) => JSON.stringify(boxes))).size).toBe(1);
    const pennies = standard.reduce((total, amount) => total + Math.round(amount * 100), 0) / 6;
    expect(Math.abs(answers[0].vatDueSales * 100 - pennies)).toBeLessThanOrEqual(0.5 + 1e-9);
  });
});

describe("sales of every asset that name none", () => {
  const account = (number) => longCodeOf("ltd", number);
  const linesBoughtOn = (first, second) => [
    newLine("S-1", "sales", account("4000"), 50000, "2025-05-01"),
    newLine("S-2", "sales", account("4006"), 797.82, "2025-08-09"),
    newLine("S-3", "sales", account("4006"), 100, "2025-09-09"),
    newLine("P-1", "purchases", account("5900"), 265.07, first),
    newLine("P-2", "purchases", account("5900"), 770.14, second),
  ];
  const taxesOf = async (lines) => {
    const answers = await Promise.all(everyOrder(lines).map((order) => deriveCompanyTax(newBook({ product: "ltd" }), order)));
    return new Set(answers.map(({ tax, soldAboveCost }) => JSON.stringify([tax, soldAboveCost.map(({ cost }) => cost)])));
  };

  // 19% of 50,000 less the 1,035.21 claimed, plus each price up to its asset's cost.
  it("take the one bought first with the first sale, whatever order the lines come in", async () => {
    expect([...(await taxesOf(linesBoughtOn("2025-07-26", "2025-06-30")))]).toEqual([JSON.stringify([9468.64, [770.14]])]);
  });

  it("take the one with the first entry number of two bought on one day", async () => {
    expect([...(await taxesOf(linesBoughtOn("2025-06-30", "2025-06-30")))]).toEqual([JSON.stringify([9372.67, [265.07]])]);
  });
});

const exampleDirs = readdirSync(EXAMPLES, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.name === "book.toml" && existsSync(join(entry.parentPath, "lines.jsonl")))
  .map((entry) => entry.parentPath)
  .sort();

// Each answer that a person files from a book, or why the book has none.
async function filedAnswers(book, lines, periodEnds) {
  const answer = async (derive) => {
    try {
      return await derive();
    } catch (error) {
      return error.message;
    }
  };
  const answers = {};
  for (const periodEnd of periodEnds) {
    answers[`VAT to ${periodEnd}`] = await answer(async () => {
      const { hmrc, hmrcExact } = await deriveVatReturn(book, lines, { periodEnd });
      return { hmrc, hmrcExact };
    });
  }
  answers.companyTax = await answer(async () => {
    const { tax, accountingPeriods, poolsCarriedForward, accounts } = await deriveCompanyTax(book, lines);
    return { tax, accountingPeriods, poolsCarriedForward, accounts };
  });
  answers.quarters = await answer(() => deriveItsaQuarterlyUpdate(book, lines));
  answers.year = await answer(() => deriveItsaAnnualSubmission(book, lines));
  answers.property = await answer(() => {
    const [periodStartDate, periodEndDate] = [book.documentInfo.periodCoveredStart, book.documentInfo.periodCoveredEnd];
    const { income, expenses } = deriveUkPropertyPeriod(book, lines, { periodStartDate, periodEndDate });
    return { income, expenses };
  });
  return answers;
}

function monthEndsOf(book) {
  const last = new Date(book.documentInfo.periodCoveredEnd);
  return Array.from({ length: 12 }, (_, back) =>
    new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1 - back, 0)).toISOString().slice(0, 10),
  );
}

// A figure to the ten-millionth of a pound, because the scenario's opening
// journal and payroll set-offs are added up in the order the lines come in.
function toTenMillionths(results) {
  return JSON.parse(JSON.stringify(results, (key, value) => (typeof value === "number" ? Number(value.toFixed(7)) : value)));
}

describe.each(exampleDirs.map((dir) => [dir.slice(EXAMPLES.length + 1), dir]))("%s with its lines shuffled", (name, dir) => {
  const { book, lines } = loadDiyaGlData(dir);

  it("files the same figures", async () => {
    const periodEnds = monthEndsOf(book);
    const filed = await filedAnswers(book, lines, periodEnds);
    const shuffle = shuffler(7);
    for (let count = 0; count < SHUFFLES; count++) expect(await filedAnswers(book, shuffle(lines), periodEnds)).toEqual(filed);
  });

  it("works out the same cells", () => {
    const shuffle = shuffler(11);
    let worked = 0;
    for (const product of PRODUCTS) {
      const cellsOf = (some) =>
        toTenMillionths(
          calculateFromDiyaGl(book, some, product, extractTaxDataFromBook(book, product), diyaGlToScenario(book, some, product)),
        );
      let cells;
      try {
        cells = cellsOf(lines);
      } catch {
        continue;
      }
      worked += 1;
      for (let count = 0; count < SHUFFLES; count++) expect(cellsOf(shuffle(lines)), product).toEqual(cells);
    }
    expect(worked).toBeGreaterThan(0);
  });
});
