// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// se-asset-list-rows.test.js — the asset lists of the Self Employed page. The
// rows give each asset at the year end and add up to the Schedule's totals, and
// the asset that a sale takes says that it is sold.

import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { describe, expect, it } from "vitest";
import * as engine from "../lib/diya-gl-engine.js";
import { loadDiyaGlData, diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import * as se from "../products/se.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
globalThis.window ??= globalThis;
for (const script of ["words.js", "entry-forms.js", "products/se.js"]) {
  await import(resolve(ROOT, "web", "diya-gl.co.uk", "public", script));
}

const day = (value) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const example = (dir) => loadDiyaGlData(resolve(ROOT, "examples", dir));

function pageOf({ book, lines }) {
  const year = Number(day(book.documentInfo.periodCoveredStart).slice(0, 4));
  const taxData = parseTOML(readFileSync(resolve(ROOT, "app", "data", `se-${year}-${year + 1}.toml`), "utf8"));
  const scenario = diyaGlToScenario(book, lines, "se");
  const results = calculateFromDiyaGl(book, lines, "se", taxData, { ...scenario, ...scenario.expected });
  const manifest = globalThis.DiyaGlProducts.se;
  const { fixedAssets } = manifest.snapshot({ engine, productMod: se, manifest, taxYearName: "", book, lines, taxData, results });
  return { ...fixedAssets, schedule: results["Fixedassets.xlsx!Schedule"] };
}

const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const soldNames = (rows) => rows.map(({ description }) => description).filter((name) => name.endsWith(" (sold)"));

describe("the Self Employed page's asset lists", () => {
  it.each(["precision-code-ltd/advanced", "brickwork-pro/se-vat", "cheese-shop/l3", "cheese-shop/l4"])(
    "hold each asset of %s at the year end",
    (dir) => {
      const { broughtForward, additions, schedule } = pageOf(example(dir));
      const all = [...broughtForward, ...additions];
      expect(sum(broughtForward, "cost")).toBeCloseTo(schedule.E57, 2);
      expect(sum(additions, "cost")).toBeCloseTo(schedule.E110, 2);
      expect(sum(all, "accumulatedDepreciation")).toBeCloseTo(schedule.J1, 2);
      expect(sum(all, "writtenDownValue")).toBeCloseTo(schedule.K1, 2);
    },
  );

  it("marks the one asset that a sale can take when the sale line names none, and none where several can be it", () => {
    const { book, lines } = example("precision-code-ltd/advanced");
    const isSale = (line) => line.sourceJournalID === "sales" && line.accountMainID === "fixed-asset-sales";
    const unnamed = lines.map(({ "diya-gl:assetID": assetID, ...line }) =>
      isSale(line) || !assetID ? line : { ...line, "diya-gl:assetID": assetID },
    );
    expect(unnamed.filter(isSale)).toHaveLength(1);
    expect(soldNames(pageOf({ book, lines: unnamed }).broughtForward)).toEqual([]);

    const ofTheVan = {
      book: { ...book, fixedAssets: book.fixedAssets.filter(({ assetID }) => assetID === "LTD-FA-1") },
      lines: unnamed.filter((line) => line.accountMainID !== "fixed-asset-purchases"),
    };
    const { broughtForward } = pageOf(ofTheVan);
    expect(soldNames(broughtForward)).toEqual(["Van (2.5 years old) (sold)"]);
    expect(broughtForward[0]).toMatchObject({ cost: 30000, accumulatedDepreciation: 17328, writtenDownValue: 0 });
    expect(soldNames(pageOf({ ...ofTheVan, lines: ofTheVan.lines.filter((line) => !isSale(line)) }).broughtForward)).toEqual([]);
  });

  it("marks the asset that a sale line names, brought into the year or bought in it", () => {
    const { book, lines } = example("precision-code-ltd/advanced");
    const sale = lines.find((line) => line.sourceJournalID === "sales" && line.accountMainID === "fixed-asset-sales");
    const naming = (assetID) => lines.map((line) => (line === sale ? { ...line, "diya-gl:assetID": assetID } : line));
    expect(soldNames(pageOf({ book, lines: naming("LTD-FA-2") }).broughtForward)).toEqual(["Laptop (0.5 years old) (sold)"]);

    const purchase = lines.find((line) => line.sourceJournalID === "purchases" && line.accountMainID === "fixed-asset-purchases");
    const bought = {
      assetID: "BOUGHT-1",
      class: "plantMachinery",
      description: "Bought",
      cost: purchase.amount,
      acquiredDate: purchase.postingDate,
    };
    const { broughtForward, additions } = pageOf({
      book: { ...book, fixedAssets: [...book.fixedAssets, bought] },
      lines: naming("BOUGHT-1").map((line) => (line === purchase ? { ...line, "diya-gl:assetID": "BOUGHT-1" } : line)),
    });
    expect(soldNames(broughtForward)).toEqual([]);
    expect(soldNames(additions)).toEqual([`${purchase.lineItemComment} (sold)`]);
  });
});
