// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// asset-sale-pairs.test.js — the warning on asset sales that name no asset and
// were paired in order, when another order gives another tax.

import { describe, expect, it } from "vitest";
import { assetsNotSold, isSold, otherPairings, pairDisposalsWithAssets, pairsThatCanChange } from "../lib/asset-disposals.js";
import { runBookChecks } from "../lib/book-checks.js";
import { deriveCompanyTax } from "../lib/derivations/index.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { TOOLS, createSession, loadIntoSession } from "../lib/mcp/diya-gl-tools.js";
import { loadTaxDataForBook } from "../lib/product-workbook.js";
import { pageOf } from "./helpers/recalculated-book.js";

const YEAR_END = { se: "2026-04-05", ltd: "2026-03-31", bst: "2026-04-05" };

const held = (assetID, cost, more) => ({
  assetID,
  class: "plantMachinery",
  description: `Asset ${assetID}`,
  cost,
  accumulatedDepreciation: cost / 5,
  taxWrittenDownValue: cost / 2,
  acquiredDate: "2022-05-01",
  ...more,
});
const sell = (date, price, assetID) => ["sales", date, "fixed-asset-sales", price, assetID && { "diya-gl:assetID": assetID }];
const buy = (date, cost) => ["purchases", date, "fixed-asset-purchases", cost];

function bookOf(product, rows, fixedAssets, turnover = 50000) {
  const book = buildNewBook({ product, businessName: "Example Trading", yearEnd: YEAR_END[product], vatRegistered: false });
  book.fixedAssets = fixedAssets;
  const lines = [["sales", "2025-05-15", "sales-product-a", turnover], ...rows].map(
    ([sourceJournalID, postingDate, accountMainID, amount, more], index) => ({
      entryNumber: `E-${index + 1}`,
      sourceJournalID,
      postingDate,
      accountMainID,
      amount,
      documentType: "invoice",
      detailComment: "Example Buyer",
      taxCode: "NA",
      taxRate: 0,
      ...more,
    }),
  );
  return { book, lines };
}

async function warningOf({ book, lines }) {
  const taxData = await loadTaxDataForBook(book);
  return runBookChecks({ book, lines, taxData }).results.find(({ id }) => id === "book-asset-sale-pairs");
}

describe("a Company that sold every asset and did not say which", () => {
  const assets = [held("H", 4000), held("J", 1000)];
  const sales = [sell("2025-08-10", 500), sell("2025-11-10", 3000)];

  it("is told which sales, the asset each was paired with, and what settles it", async () => {
    // 3,000 is above the 1,000 that J cost, so the pool of 2,500 takes 1,500 in order, and claims 18% of
    // what is left: 19% of 49,820. It takes 3,500 the other way, which is a charge of 1,000 on a profit
    // of 51,000: 25% of it, less 3/200 of 199,000.
    const inOrder = bookOf("ltd", sales, assets);
    const otherWay = bookOf("ltd", [sell("2025-08-10", 500, "J"), sell("2025-11-10", 3000, "H")], assets);
    const taxes = [];
    for (const { book, lines } of [inOrder, otherWay]) taxes.push((await deriveCompanyTax(book, lines)).tax);
    expect(taxes).toEqual([9465.8, 9765]);

    const warning = await warningOf(inOrder);
    expect(warning).toMatchObject({
      tier: "warning",
      result: "warn",
      actual: 2,
      offenders: [
        { entryNumber: "E-2", amount: 500, detail: "Taken as the sale of Asset H" },
        { entryNumber: "E-3", amount: 3000, detail: "Taken as the sale of Asset J" },
      ],
    });
    expect(warning.consequence).toContain("E-2 with Asset H, E-3 with Asset J");
    expect(warning.consequence).toContain("Name the asset on each sale");
    expect((await warningOf(otherWay)).result).toBe("pass");
  });

  it.each([
    ["every price is under the cost of each asset", [sell("2025-08-10", 500), sell("2025-11-10", 900)], assets, 50000],
    ["no tax is due either way", [...sales, ["purchases", "2025-06-01", "legal-and-professional", 60000]], assets, 50000],
    ["one sale names its asset, so the other is certain", [sell("2025-08-10", 500, "H"), sell("2025-11-10", 3000)], assets, 50000],
    [
      "the entry of each asset has the day it was sold",
      sales,
      [held("H", 4000, { disposedDate: "2025-11-10" }), held("J", 1000, { disposedDate: "2025-08-10" })],
      50000,
    ],
    [
      "the second asset was bought after the first sale",
      [sell("2025-08-10", 500), buy("2025-09-01", 1000), sell("2025-11-10", 3000)],
      [held("H", 4000)],
      50000,
    ],
    ["an asset is left that gives the same tax", [sell("2025-11-10", 900)], assets, 50000],
    ["the one asset left was bought after the sale", [sell("2025-08-10", 3000), buy("2025-09-01", 1000)], [held("H", 4000)], 50000],
  ])("is told nothing when %s", async (_, rows, fixedAssets, turnover) => {
    expect((await warningOf(bookOf("ltd", rows, fixedAssets, turnover))).result).toBe("pass");
  });

  it("is told of one sale, where the asset that no sale takes gives another tax", async () => {
    // H takes the whole 3,000. J cost 1,000, and would take no more.
    const source = bookOf("ltd", [sell("2025-11-10", 3000)], assets);
    const warning = await warningOf(source);
    expect(warning).toMatchObject({
      result: "warn",
      actual: 1,
      offenders: [{ entryNumber: "E-2", detail: "Taken as the sale of Asset H" }],
    });
    expect(warning.consequence).toContain("taken with the next asset that it can be: E-2 with Asset H. Another asset gives another tax.");
    expect((await warningOf(bookOf("ltd", [sell("2025-11-10", 3000, "H")], assets))).result).toBe("pass");
  });

  it("is told by the assistant's list of checks in the same words", async () => {
    const source = bookOf("ltd", sales, assets);
    const session = createSession();
    loadIntoSession(session, source.book, source.lines);
    const answer = await TOOLS.checks.handler(session, {});
    const said = answer.checks.find(({ id }) => id === "book-asset-sale-pairs");
    expect([said.verdict, said.consequence]).toEqual(["warn", (await warningOf(source)).consequence]);
  });

  it("is told of assets bought in the year too", async () => {
    const warning = await warningOf(bookOf("ltd", [buy("2025-06-01", 4000), buy("2025-06-02", 1000), ...sales], []));
    expect(warning.offenders.map(({ entryNumber }) => entryNumber)).toEqual(["E-4", "E-5"]);
  });
});

describe("a Self Employed business that sold every asset and did not say which", () => {
  const sales = [sell("2025-08-10", 500), sell("2025-11-10", 3000)];

  it("is told when one of them has private use, whose balancing charge is its own", async () => {
    const car = held("C", 4000, { class: "motorVehicles", car: true, singleAssetPool: true, privateUseProportion: 0.5 });
    const inOrder = bookOf("se", sales, [car, held("J", 4000)]);
    const named = (first, second) =>
      bookOf("se", [sell("2025-08-10", 500, first), sell("2025-11-10", 3000, second)], [car, held("J", 4000)]);
    const taxes = [];
    for (const source of [inOrder, named("C", "J"), named("J", "C")]) taxes.push((await pageOf(source)).cells["Income Tax"].E18);
    expect(taxes[0]).toBeCloseTo(taxes[1], 2);
    expect(Math.abs(taxes[0] - taxes[2])).toBeGreaterThan(1);

    const { result, offenders } = await warningOf(inOrder);
    expect([result, offenders.map(({ detail }) => detail)]).toEqual([
      "warn",
      ["Taken as the sale of Asset C", "Taken as the sale of Asset J"],
    ]);
  });

  it("is told of one sale, where the asset left has private use", async () => {
    const car = held("C", 4000, { class: "motorVehicles", car: true, singleAssetPool: true, privateUseProportion: 0.5 });
    const warning = await warningOf(bookOf("se", [sell("2025-11-10", 3000)], [car, held("J", 4000)]));
    expect(warning.offenders.map(({ detail }) => detail)).toEqual(["Taken as the sale of Asset C"]);
  });

  it("is told nothing of assets of one pool", async () => {
    expect((await warningOf(bookOf("se", [sell("2025-11-10", 3000)], [held("H", 4000), held("J", 1000)]))).result).toBe("pass");
    expect((await warningOf(bookOf("se", sales, [held("H", 4000), held("J", 1000)]))).result).toBe("pass");
  });
});

describe("the other ways to pair sales with assets", () => {
  const pairsOf = (sales, assets) => sales.map((disposal, index) => ({ disposal, asset: assets[index] }));
  const keyOf = (pairs) =>
    String(pairs.filter(isSold).reduce((total, { disposal, asset }) => total + Math.min(disposal.price, asset.cost), 0));

  // Every way, by trying each order of the assets.
  const everyOrder = (items) =>
    items.length < 2 ? [items] : items.flatMap((item, index) => everyOrder(items.toSpliced(index, 1)).map((rest) => [item, ...rest]));

  it("have another total whenever any order of the assets has one", () => {
    let seed = 7;
    const next = (limit) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
    let found = 0;
    for (let trial = 0; trial < 300; trial++) {
      const size = 2 + next(3);
      const dayOf = () => `2025-0${1 + next(6)}-01`;
      const assets = Array.from({ length: size }, () => ({ cost: 1 + next(5), ...(next(2) && { date: dayOf() }) })).sort((a, b) =>
        (a.date ?? "").localeCompare(b.date ?? ""),
      );
      const sales = Array.from({ length: size }, () => ({ price: 1 + next(5), date: dayOf() })).sort((a, b) =>
        a.date.localeCompare(b.date),
      );
      const isGood = (order) => order.every((asset, index) => !asset.date || asset.date <= sales[index].date);
      if (!isGood(assets)) continue;
      const own = pairsOf(sales, assets);
      const totals = new Set(
        everyOrder(assets)
          .filter(isGood)
          .map((order) => keyOf(pairsOf(sales, order))),
      );
      const ways = [...otherPairings(own, keyOf)];
      expect(ways.length > 0, JSON.stringify({ sales, assets })).toBe(totals.size > 1);
      for (const way of ways) expect(totals.has(keyOf(way)) && keyOf(way) !== keyOf(own)).toBe(true);
      if (pairsThatCanChange(own).length === 0) expect(totals.size).toBe(1);
      found += ways.length > 0 ? 1 : 0;
    }
    expect(found).toBeGreaterThan(30);
  });

  it("have another total whenever an asset that no sale takes gives one", () => {
    let seed = 11;
    const next = (limit) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
    const dayOf = () => `2025-0${1 + next(6)}-01`;
    let found = 0;
    for (let trial = 0; trial < 300; trial++) {
      const sales = Array.from({ length: 1 + next(2) }, () => ({ price: 1 + next(5), date: dayOf() }));
      const assets = Array.from({ length: sales.length + 1 + next(2) }, () => ({ cost: 1 + next(5), ...(next(2) && { date: dayOf() }) }));
      const { assetOf, unpaired } = pairDisposalsWithAssets(sales, assets);
      if (unpaired.length > 0) continue;
      const own = [...[...assetOf].map(([disposal, asset]) => ({ disposal, asset })), ...assetsNotSold(assets, assetOf)];
      const totals = new Set(
        everyOrder(assets)
          .filter((order) => sales.every((sale, index) => !order[index].date || order[index].date <= sale.date))
          .map((order) => keyOf(pairsOf(sales, order))),
      );
      const ways = [...otherPairings(own, keyOf)];
      expect(ways.length > 0, JSON.stringify({ sales, assets })).toBe(totals.size > 1);
      for (const way of ways) expect(totals.has(keyOf(way)) && keyOf(way) !== keyOf(own)).toBe(true);
      if (pairsThatCanChange(own).length === 0) expect(totals.size).toBe(1);
      found += ways.length > 0 ? 1 : 0;
    }
    expect(found).toBeGreaterThan(30);
  });
});
