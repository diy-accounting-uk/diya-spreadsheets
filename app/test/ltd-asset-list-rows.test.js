// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// ltd-asset-list-rows.test.js — the asset lists of the Company page. The rows
// give each asset at the year end and add up to the Schedule's totals, and the
// asset that a sale takes says that it is sold.

import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import * as engine from "../lib/diya-gl-engine.js";
import { loadDiyaGlData, diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { loadTaxDataForBook } from "../lib/product-workbook.js";
import * as ltd from "../products/ltd.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
globalThis.window ??= globalThis;
for (const script of ["words.js", "entry-forms.js", "products/ltd.js"]) {
  await import(resolve(ROOT, "web", "diya-gl.co.uk", "public", script));
}

const example = (dir) => loadDiyaGlData(resolve(ROOT, "examples", dir));

async function pageOf({ book, lines }) {
  const taxData = await loadTaxDataForBook(book);
  const results = calculateFromDiyaGl(book, lines, "ltd", taxData, diyaGlToScenario(book, lines, "ltd"));
  const manifest = globalThis.DiyaGlProducts.ltd;
  const { fixedAssets } = manifest.snapshot({ engine, productMod: ltd, manifest, taxYearName: "", book, lines, taxData, results });
  return { ...fixedAssets, schedule: results["Fixedassets.xlsx!Schedule"] };
}

const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const soldNames = (rows) => rows.map(({ description }) => description).filter((name) => name.endsWith(" (sold)"));
const isSale = (line) => line.sourceJournalID === "sales" && line.accountMainID === "fixed-asset-sales";
const isPurchase = (line) => line.sourceJournalID === "purchases" && line.accountMainID === "fixed-asset-purchases";

describe("the Company page's asset lists", () => {
  it.each(["cheese-shop/l5", "cheese-shop/l6"])("add up to the Schedule's totals at the year end of %s", async (dir) => {
    const { broughtForward, additions, schedule } = await pageOf(example(dir));
    expect(additions).toEqual([]);
    expect(broughtForward).toHaveLength(3);
    expect(sum(broughtForward, "accumulatedDepreciation")).toBeCloseTo(schedule.J1, 2);
    expect(sum(broughtForward, "writtenDownValue")).toBeCloseTo(schedule.K1, 2);
  });

  it("give each asset of a book its depreciation for the year, and keep its class", async () => {
    const { broughtForward } = await pageOf(example("cheese-shop/l5"));
    expect(broughtForward).toEqual([
      {
        description: "Shop computer",
        assetClass: "Computer & technology",
        cost: 900,
        accumulatedDepreciation: 900,
        writtenDownValue: 0,
      },
      {
        description: "Shop till and card reader",
        assetClass: "Plant & machinery",
        cost: 1200,
        accumulatedDepreciation: 480,
        writtenDownValue: 720,
      },
      {
        description: "Used delivery van",
        assetClass: "Motor vehicles",
        cost: 7500,
        accumulatedDepreciation: 7500,
        writtenDownValue: 0,
      },
    ]);
  });

  it("keep what the book states for an asset past the last row of its class", async () => {
    const { book, lines } = example("cheese-shop/l5");
    const more = Array.from({ length: 8 }, (_, index) => ({
      assetID: `MORE-${index}`,
      class: "plantMachinery",
      description: `Shelf ${index}`,
      cost: 100,
      accumulatedDepreciation: 10,
      acquiredDate: "2025-06-01",
    }));
    const { broughtForward } = await pageOf({ book: { ...book, fixedAssets: [...book.fixedAssets, ...more] }, lines });
    const figuresOf = (name) => {
      const { accumulatedDepreciation, writtenDownValue } = broughtForward.find(({ description }) => description === name);
      return [accumulatedDepreciation, writtenDownValue];
    };
    expect(figuresOf("Shelf 6")).toEqual([20, 80]);
    expect(figuresOf("Shelf 7")).toEqual([10, 90]);
  });

  it("mark the one asset that a sale can take when the sale line names none, and none where several can be it", async () => {
    const { book, lines } = example("precision-code-ltd/full");
    const unnamed = lines.map(({ "diya-gl:assetID": assetID, ...line }) =>
      isSale(line) || !assetID ? line : { ...line, "diya-gl:assetID": assetID },
    );
    expect(unnamed.filter(isSale)).toHaveLength(1);
    expect(soldNames((await pageOf({ book, lines: unnamed })).broughtForward)).toEqual([]);

    const ofTheVan = {
      book: { ...book, fixedAssets: book.fixedAssets.filter(({ assetID }) => assetID === "LTD-FA-1") },
      lines: unnamed.filter((line) => !isPurchase(line)),
    };
    const { broughtForward, additions } = await pageOf(ofTheVan);
    expect(soldNames(broughtForward)).toEqual(["Van (2.5 years old) (sold)"]);
    expect(broughtForward.find(({ description }) => description.endsWith("(sold)")).writtenDownValue).toBe(0);
    expect(soldNames(additions)).toEqual([]);
    expect(soldNames((await pageOf({ ...ofTheVan, lines: ofTheVan.lines.filter((line) => !isSale(line)) })).broughtForward)).toEqual([]);
  });

  it("mark the asset that a sale line names, brought into the year or bought in it", async () => {
    const { book, lines } = example("precision-code-ltd/full");
    const naming = (assetID) => lines.map((line) => (isSale(line) ? { ...line, "diya-gl:assetID": assetID } : line));
    const held = book.fixedAssets.find(({ description }) => description.startsWith("Laptop"));
    expect(soldNames((await pageOf({ book, lines: naming(held.assetID) })).broughtForward)).toEqual([`${held.description} (sold)`]);

    const purchase = lines.find(isPurchase);
    const bought = {
      assetID: "BOUGHT-1",
      class: "plantMachinery",
      description: "Bought",
      cost: purchase.amount,
      acquiredDate: purchase.postingDate,
    };
    const { broughtForward, additions } = await pageOf({
      book: { ...book, fixedAssets: [...book.fixedAssets, bought] },
      lines: naming("BOUGHT-1").map((line) => (line === purchase ? { ...line, "diya-gl:assetID": "BOUGHT-1" } : line)),
    });
    expect(soldNames(broughtForward)).toEqual([]);
    expect(soldNames(additions)).toEqual([`${purchase.detailComment} (sold)`]);
  });
});
