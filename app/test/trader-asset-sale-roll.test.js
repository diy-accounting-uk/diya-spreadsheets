// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// trader-asset-sale-roll.test.js — what a sale leaves for the next year of a
// Basic Sole Trader or Taxi Driver book: the assets still owned, and what each
// pool holds of the assets sold.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { createMethods } from "../lib/mcp/server.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { SALE_CASES, VAN_CASES } from "./helpers/asset-sale-cases.js";
import { traderBook } from "./helpers/ended-trade-book.js";

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "..", "data");
const TAX_DATA = parseTOML(readFileSync(resolve(DATA, "se-2026-2027.toml"), "utf8"));
const roll = async ({ book, lines }) => {
  const reply = await createMethods()["tools/call"]({ name: "roll_forward", arguments: { book, lines } });
  return JSON.parse(reply.content[0].text);
};
const carried = ({ book }) => (book.fixedAssets || []).map(({ assetID, taxWrittenDownValue }) => [assetID, taxWrittenDownValue]);
const held = (value, more) => ({ row: "held", value, ...more });

describe.each(["bst", "taxi"])("the next year of a %s book that sold an asset", (product) => {
  it.each([...SALE_CASES, ...VAN_CASES])("opens on what the sheet carries: $name", async ({ assets, ended }) => {
    const { book, lines } = traderBook(product, assets, ended && "2026-12-31");
    const rolled = await roll({ book, lines });
    expect(rolled.rollChecks.map(({ key }) => key)).toContain("fixedAssets.taxWrittenDownValue");
    expect(rolled.rollChecks.filter(({ result }) => result !== "pass")).toEqual([]);
    const sold = assets.flatMap(({ soldFor }, index) => (soldFor === undefined ? [] : [`A-${index + 1}`]));
    expect(carried(rolled).filter(([assetID]) => sold.includes(assetID))).toEqual([]);
  });

  it("takes in no asset that the year bought and sold, and keeps what the pool holds of it", async () => {
    const car = { row: "boughtCar", value: 8000, soldFor: 6000 };
    expect(carried(await roll(traderBook(product, [car])))).toEqual([["FA-MAIN-POOL", 1720]]);
    expect(carried(await roll(traderBook(product, [{ row: "bought", value: 4000, soldFor: 3000 }])))).toEqual([]);
  });

  it("divides a pool between the asset kept and the one sold, and takes a price above the value off the asset kept", async () => {
    expect(carried(await roll(traderBook(product, [held(3000, { soldFor: 1000 }), held(5000)])))).toEqual([
      ["A-2", 4300],
      ["FA-MAIN-POOL", 1720],
    ]);
    expect(carried(await roll(traderBook(product, [held(3000, { soldFor: 4000 }), held(5000)])))).toEqual([["A-2", 3440]]);
  });

  it("keeps the special rate pool apart, and claims on each balance at its own rate", async () => {
    const assets = [{ row: "heldCar", value: 5000, soldFor: 2000, special: true }, held(3000, { soldFor: 1000 })];
    const next = await roll(traderBook(product, assets));
    expect(carried(next)).toEqual([
      ["FA-MAIN-POOL", 1720],
      ["FA-SPECIAL-RATE-POOL", 2820],
    ]);
    const cells = calculateFromDiyaGl(next.book, next.lines, product, TAX_DATA, diyaGlToScenario(next.book, next.lines, product));
    expect(cells["SE Short"].O80).toBeCloseTo(1720 * 0.14 + 2820 * 0.06, 2);
  });

  it("reads each pool's balance back from the next year's workbook", async () => {
    const assets = [{ row: "heldCar", value: 5000, soldFor: 2000, special: true }, held(3000, { soldFor: 1000 })];
    const { book, lines } = traderBook(product, assets);
    const next = await roll({ book, lines });
    const { files } = await saveWorkbookFiles(next.book, [...next.lines, { ...lines[0], postingDate: "2027-06-15" }]);
    const read = await readBookSource(files[0].bytes, files[0].name, { products: PRODUCTS });
    const balances = read.book.fixedAssets.map(({ cost, taxWrittenDownValue, capitalAllowancePool }) => [
      cost,
      taxWrittenDownValue,
      capitalAllowancePool,
    ]);
    expect(balances).toEqual([
      [0, 1720, undefined],
      [0, 2820, "special"],
    ]);
  }, 60000);

  it("holds one balance for a pool, however many years it sells in", async () => {
    const { book, lines } = traderBook(product, [held(5000, { soldFor: 300 })]);
    book.fixedAssets.push({ assetID: "FA-MAIN-POOL", class: "motorVehicles", cost: 0, taxWrittenDownValue: 1720 });
    const after = await roll({ book, lines });
    expect(after.rollChecks.filter(({ result }) => result !== "pass")).toEqual([]);
    expect(carried(after)).toEqual([["FA-MAIN-POOL", 5521.2]]);
  });
});
