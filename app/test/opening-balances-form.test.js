// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// opening-balances-form.test.js — the form of each product has a box for every
// opening balance that the edit takes and for no other, and what the engine says
// a balance is now is the figure that the workbook starts from.

import { describe, expect, it } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { openingBalancesLock, openingBalancesOf, setOpeningBalances } from "../lib/diya-gl-engine.js";
import { buildOpeningBalance, toV2OpeningBalances } from "../lib/scenario-extractor.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
globalThis.window ??= globalThis;
for (const script of ["words.js", "entry-forms.js", "products/bst.js", "products/se.js", "products/ltd.js", "products/taxi.js"]) {
  await import(resolve(ROOT, "web", "diya-gl.co.uk", "public", script));
}

const example = (...path) => loadDiyaGlData(resolve(ROOT, "examples", ...path));
const BOOKS = {
  ltd: example("precision-code-ltd", "full"),
  se: example("precision-code-ltd", "advanced"),
  bst: example("brickwork-pro", "bst-nonvat"),
};
const named = (balances) =>
  balances.reduce((table, { path, amount }) => {
    if (amount === 0) return table;
    if (path.length === 1) return { ...table, [path[0]]: amount };
    return { ...table, [path[0]]: { ...table[path[0]], [path[1]]: amount } };
  }, {});

describe("the opening balances form", () => {
  it.each(Object.keys(BOOKS))("has a box for each balance that the %s edit takes", (product) => {
    const { book, lines } = BOOKS[product];
    const boxes = globalThis.DiyaGlProducts[product].openingBalances.groups.flatMap(({ balances }) =>
      balances.map(({ path }) => path.join(".")),
    );
    expect([...boxes].sort()).toEqual(
      openingBalancesOf(book, lines)
        .map(({ path }) => path.join("."))
        .sort(),
    );
    expect(new Set(boxes).size).toBe(boxes.length);
  });

  it("is not there for a Taxi Driver", () => {
    expect(globalThis.DiyaGlProducts.taxi.openingBalances).toBeUndefined();
  });
});

describe("what each opening balance is now", () => {
  it("is the opening journal's figure in a Company, and the two sides agree", () => {
    const { book, lines } = BOOKS.ltd;
    const held = openingBalancesOf(book, lines);
    expect(named(held)).toEqual(toV2OpeningBalances(buildOpeningBalance(lines)));
    const pence = (isCapital) =>
      held
        .filter((one) => one.isCapital === isCapital)
        .reduce((sum, { side, amount }) => sum + Math.round(amount * 100) * (side === (isCapital ? "C" : "D") ? 1 : -1), 0);
    expect(pence(false)).toBe(pence(true));
    expect(pence(true)).toBeGreaterThan(0);
  });

  it("is the table's figure in a Company with no opening journal", () => {
    const { book } = BOOKS.ltd;
    const openingBalances = { stock: 250, retainedEarnings: 250 };
    expect(named(openingBalancesOf({ ...book, openingBalances }, []))).toEqual(openingBalances);
  });

  it.each([
    ["se", { bankAccounts: { "current-account": 1250.5, "cash-account": -40 }, stock: 300 }],
    ["bst", { tradeDebtors: 640, tradeCreditors: 75.25 }],
  ])("is what the %s edit set", (product, balances) => {
    const { book, lines } = BOOKS[product];
    const next = setOpeningBalances(book, lines, { balances, reason: "The bank letter shows another figure" });
    expect(named(openingBalancesOf(next.book, next.lines))).toEqual(balances);
  });
});

describe("what locks the opening balances", () => {
  it("is a close or filed accounts over the first day, and no later period and no VAT return", () => {
    const { book } = BOOKS.ltd;
    const april = { periodStart: "2025-04-01", periodEnd: "2025-04-30" };
    const closed = (period) => ({ ...book, "diya-gl:periodCloses": [{ ...period, closedDate: "2025-06-02", reason: "Agreed" }] });
    expect(openingBalancesLock(closed(april))).toMatchObject({ kind: "close", ...april });
    expect(openingBalancesLock(closed({ periodStart: "2025-05-01", periodEnd: "2025-05-31" }))).toBeUndefined();
    const filed = (kind) => ({
      ...book,
      "diya-gl:filings": [{ kind, periodStart: "2025-04-01", periodEnd: "2026-03-31", filedDate: "2026-06-30" }],
    });
    expect(openingBalancesLock(filed("accounts"))).toMatchObject({ kind: "accounts" });
    expect(openingBalancesLock(filed("vat"))).toBeUndefined();
  });
});
