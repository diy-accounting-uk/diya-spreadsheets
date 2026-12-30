// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// single-file-asset-names.test.js — an asset bought in the year keeps its
// description when a Basic Sole Trader or Taxi Driver workbook is read, saved
// and read again.

import { describe, it, expect } from "vitest";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { traderBook } from "./helpers/ended-trade-book.js";

// Two alike on one day, a car on the special rate and one with private use.
const ASSETS = [
  { row: "bought", value: 900 },
  { row: "bought", value: 900 },
  { row: "boughtCar", value: 6000, special: true },
  { row: "boughtCar", value: 7000, share: 0.2 },
];

describe.each(["bst", "taxi"])("the assets that a %s workbook says were bought", (product) => {
  it("keep their descriptions through a workbook read and saved again", async () => {
    const { book, lines } = traderBook(product, ASSETS);
    for (const line of lines) {
      const asset = book.fixedAssets.find(({ assetID }) => assetID === line["diya-gl:assetID"]);
      if (asset) line.lineItemComment = asset.description;
    }
    const throughWorkbook = async (source) => {
      const { files } = await saveWorkbookFiles(source.book, source.lines);
      return readBookSource(files[0].bytes, files[0].name, { products: PRODUCTS });
    };
    const once = await throughWorkbook({ book, lines });
    const twice = await throughWorkbook(once);
    expect(once.book.fixedAssets.map(({ description }) => description).sort()).toEqual(["Asset 1", "Asset 2", "Asset 3", "Asset 4"]);
    expect(twice.book.fixedAssets).toEqual(once.book.fixedAssets);
    expect(twice.lines).toEqual(once.lines);
  }, 60000);
});
