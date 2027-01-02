// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// ltd-assets-by-hand.test.js — the assets and the asset sales of made-up
// Company books: the accounts, the Corporation Tax and the workbook, each
// figure worked out by hand. Plant depreciates at 10% of its cost a year and
// claims the annual investment allowance on the whole of it.

import { describe, it, expect } from "vitest";
import { runBookChecks } from "../lib/book-checks.js";
import { extractTaxDataFromBook } from "../lib/diya-gl-loader.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { deriveCompanyTax } from "../lib/derivations/index.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { pageOf } from "./helpers/recalculated-book.js";

const SALE = ["sales", "2025-05-15", "sales-product-a", 50000];
const buy = (date, assetID, cost, more) => [
  "purchases",
  date,
  "fixed-asset-purchases",
  cost,
  { ...(assetID && { "diya-gl:assetID": assetID }), ...more },
];
const sell = (date, assetID, price) => ["sales", date, "fixed-asset-sales", price, assetID ? { "diya-gl:assetID": assetID } : {}];
const plant = (acquiredDate) => ({ assetID: "P", class: "plantMachinery", description: "Plant", cost: 4000, acquiredDate });
const held = (assetID) => ({
  assetID,
  class: "plantMachinery",
  description: `Held ${assetID}`,
  cost: 4000,
  accumulatedDepreciation: 800,
  taxWrittenDownValue: 1000,
  acquiredDate: "2022-05-01",
});

function bookOf(rows, fixedAssets = []) {
  const book = buildNewBook({ product: "ltd", businessName: "Example Trading Ltd", yearEnd: "2026-03-31", vatRegistered: false });
  book.fixedAssets = fixedAssets;
  const lines = rows.map(([sourceJournalID, postingDate, accountMainID, amount, more], index) => ({
    entryNumber: `E-${index + 1}`,
    sourceJournalID,
    postingDate,
    accountMainID,
    amount,
    documentType: "invoice",
    detailComment: "Example",
    taxCode: "NA",
    taxRate: 0,
    ...more,
  }));
  return { book, lines };
}

const leftOutBySave = async ({ book, lines }) =>
  ((await saveWorkbookFiles(book, lines)).leftOut ?? []).map(({ entryNumber, amount, reason }) => [entryNumber, amount, reason]);

describe("a save of a Company book with a sale that is on no asset's row", () => {
  it("goes on, and names the sale in what the package leaves out", async () => {
    const source = bookOf([SALE, sell("2025-08-10", "H", 3000), sell("2025-11-10", "H", 50)], [held("H")]);
    expect(await leftOutBySave(source)).toEqual([
      ["E-3", 50, expect.stringMatching(/on the Sales sheets, and on no asset's row of the Schedule/)],
    ]);
    const { inputs } = await pageOf(source);
    const schedule = inputs.writes["Fixedassets.xlsx"].Schedule;
    expect(Object.entries(schedule).filter(([cell]) => /^V\d/.test(cell))).toEqual([[expect.any(String), 3000]]);
  }, 60000);
});

/** The profit of the accounts and the tax on it. */
async function resultOf(source) {
  const { cells } = await pageOf(source);
  const { tax } = await deriveCompanyTax(source.book, source.lines);
  return { depreciation: cells["Fixedassets.xlsx!Schedule"].I1, profit: cells["MnthP&L"].B45, tax };
}

const expectResult = async (source, byHand) => {
  const result = await resultOf(source);
  for (const [figure, value] of Object.entries(byHand)) expect(result[figure], figure).toBeCloseTo(value, 2);
};

describe("an asset of a Company's register whose purchase the figures do not count", () => {
  it.each([
    ["has a draft purchase", "2025-07-10", { postingStatus: "draft" }],
    ["is bought after the book's year", "2026-06-10", {}],
  ])("is not charged as one held all year when it %s", async (_, day, more) => {
    await expectResult(bookOf([SALE, buy(day, "P", 4000, more)], [plant(day)]), { depreciation: 0, profit: 50000, tax: 9500 });
  });

  it("is charged and claimed once when its purchase counts", async () => {
    // Profit: 50,000 less 400. Tax: 19% of 50,000 less the 4,000 claimed.
    await expectResult(bookOf([SALE, buy("2025-07-10", "P", 4000)], [plant("2025-07-10")]), {
      depreciation: 400,
      profit: 49600,
      tax: 8740,
    });
  });

  it.each([
    ["the day before the year", { acquiredDate: "2025-03-31" }],
    ["a day that the register does not give", { acquiredDate: undefined }],
  ])("is held all year when it was acquired on %s", async (_, acquired) => {
    // Tax: 19% of 50,000 less 18% of the 1,000 brought forward.
    await expectResult(bookOf([SALE], [{ ...held("H"), ...acquired }]), { depreciation: 400, profit: 49600, tax: 9465.8 });
  });
});

describe("the asset that a Company's sale sells", () => {
  it("is none of the book's when the sale names one that the book does not have", async () => {
    const source = bookOf([SALE, sell("2025-11-10", "ZZ", 3000)], [held("H")]);
    await expectResult(source, { depreciation: 400, profit: 49600, tax: 9465.8 });
    expect(await leftOutBySave(source)).toEqual([["E-2", 3000, expect.stringMatching(/names asset ZZ/)]]);
  }, 60000);

  it("is the one that it can be when the sale names none, bought in the year", async () => {
    // A loss of 600 on 3,600. Tax: 50,000 less the 4,000 claimed, plus the 3,000.
    const source = bookOf([SALE, buy("2025-07-10", "P", 4000), sell("2025-11-10", null, 3000)], [plant("2025-07-10")]);
    await expectResult(source, { depreciation: 400, profit: 49000, tax: 9310 });
  });

  it("is settled for one sale by what another takes, and is not one bought after the sale", async () => {
    // Losses of 800 and 600. The prices take the pool 4,000 below nil, which the 4,000 claimed meets.
    const source = bookOf(
      [SALE, sell("2025-11-10", null, 3000), sell("2025-05-20", null, 2000), buy("2025-07-10", "P", 4000)],
      [held("H"), plant("2025-07-10")],
    );
    await expectResult(source, { depreciation: 800, profit: 47800, tax: 9500 });
  });

  it("is the next one in order, and the sale stays in the figures, when more than one can be it", async () => {
    // A profit of 200 on 2,800. The price takes the pool of 2,000 to 1,000 below nil, which is a charge:
    // 25% of 51,000 less marginal relief of 3/200 of 199,000.
    const source = bookOf([SALE, sell("2025-11-10", null, 3000)], [held("H"), held("J")]);
    await expectResult(source, { depreciation: 800, profit: 49400, tax: 9765 });
    expect(await leftOutBySave(source)).toEqual([]);
  }, 60000);

  it("is the van that a Company holds first, beside a laptop and its premises", async () => {
    const vat = { taxCode: "S", taxRate: 0.2 };
    const sale = ["sales", "2025-05-15", "sales-product-a", 120000, vat];
    const assets = [
      {
        assetID: "VAN",
        class: "motorVehicles",
        description: "Van",
        cost: 30000,
        accumulatedDepreciation: 10000,
        taxWrittenDownValue: 24000,
      },
      { assetID: "LAP", class: "computerTechnology", description: "Laptop", cost: 3000, accumulatedDepreciation: 300 },
      { assetID: "LAND", class: "landBuildings", description: "Premises", cost: 200000, accumulatedDepreciation: 0 },
    ];
    const registered = (rows) => {
      const source = bookOf(rows, assets);
      Object.assign(source.book.entityInformation, { "diya-gl:vatRegistered": true, "diya-gl:vatNumber": "123456789" });
      return source;
    };
    const disposal = (more) => ["sales", "2025-10-10", "fixed-asset-sales", 15000, { ...vat, ...more }];
    const [named, unnamed, none] = await Promise.all(
      [[sale, disposal({ "diya-gl:assetID": "VAN" })], [sale, disposal()], [sale]].map((rows) => resultOf(registered(rows))),
    );
    // 12,500 comes off the pool of 24,000, so 18% of 11,500 is claimed: 97,930 of profit.
    // With no sale 18% of 24,000 is, and the tax is too low by 26.5% of 2,250.
    const taxOn = (profit) => 0.25 * profit - 0.015 * (250000 - profit);
    expect(unnamed.tax).toBeCloseTo(taxOn(100000 - 2070), 2);
    expect(none.tax).toBeCloseTo(taxOn(100000 - 4320), 2);
    expect(unnamed.tax - none.tax).toBeCloseTo(596.25, 2);
    expect(unnamed).toEqual(named);
  });

  it("is paired in order when every asset is sold, the sales by their dates", async () => {
    // Losses of 2,100. Tax: 25% of 51,500 less marginal relief of 3/200 of 198,500.
    const source = bookOf([SALE, sell("2025-12-10", null, 500), sell("2025-11-10", null, 3000)], [held("H"), held("J")]);
    await expectResult(source, { depreciation: 800, profit: 47100, tax: 9897.5 });
    const schedule = (await pageOf(source)).inputs.writes["Fixedassets.xlsx"].Schedule;
    const priceOf = (name) =>
      schedule[
        `V${Object.keys(schedule)
          .find((cell) => cell.startsWith("C") && schedule[cell] === name)
          .slice(1)}`
      ];
    expect([priceOf("Held H"), priceOf("Held J")]).toEqual([3000, 500]);
  });

  it("is never one under a lease when the sale names none", async () => {
    const leased = { ...held("L"), leaseID: "LEASE-1" };
    const source = bookOf([SALE, sell("2025-11-10", null, 3000)], [leased, held("H")]);
    source.book.leases = [
      {
        leaseID: "LEASE-1",
        description: "Held L",
        assetClass: "plantMachinery",
        commencementDate: "2022-05-01",
        termMonths: 60,
        payment: 100,
        paymentsAYear: 12,
        annualRate: 0.05,
        onBalanceSheet: true,
      },
    ];
    const { cells, inputs } = await pageOf(source);
    const schedule = inputs.writes["Fixedassets.xlsx"].Schedule;
    const sold = Object.keys(schedule).filter((cell) => /^V\d/.test(cell));
    expect(sold.map((cell) => schedule[`C${cell.slice(1)}`])).toEqual(["Held H"]);
    expect(cells["Fixedassets.xlsx!Schedule"].W1).toBe(4000);
  });

  it.each([
    ["the one asset that the book bought", [buy("2025-07-10", "P", 4000), sell("2025-11-10", null, 3000)], [plant("2025-07-10")], []],
    ["an asset that the book does not have", [sell("2025-11-10", "ZZ", 3000)], [held("H")], ["E-2"]],
    ["one of two", [sell("2025-11-10", null, 3000)], [held("H"), held("J")], []],
    ["each of two", [sell("2025-11-10", null, 3000), sell("2025-12-10", null, 500)], [held("H"), held("J")], []],
  ])("is %s: the check of the Schedule's rows names the same sales", (_, rows, fixedAssets, named) => {
    const { book, lines } = bookOf([SALE, ...rows], fixedAssets);
    const { results } = runBookChecks({ book, lines, taxData: extractTaxDataFromBook(book, "ltd") });
    const check = results.find(({ id }) => id === "book-ltd-fixed-asset-rows-fit-schedule");
    expect(check.offenders.map(({ entryNumber }) => entryNumber)).toEqual(named);
  });
});
