// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// final-trading-date.test.js — the book field for the day a sole trader's
// trade ended: which books take it, what reads and writes it, and what a
// workbook that states the date gives.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { toExcelSerial } from "../lib/spreadsheet-runner.js";
import { statedFinalTradingDate } from "../lib/xlsx-exporter.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { validateBook } from "../lib/diya-gl-schema.js";
import { diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { readBookSource, writeBookJson } from "../lib/diya-gl-interchange.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { buildSingleFileAnnualSubmission } from "../lib/calculators/single-file-derivations.js";
import { PRODUCTS, productModule } from "../lib/products.js";
import { traderBook } from "./helpers/ended-trade-book.js";
import { workbookToOpen } from "./helpers/workbook-stating-date.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIELD = "diya-gl:finalTradingDate";
const ratesOf = (year) => parseTOML(readFileSync(resolve(APP, "data", `se-${year}-${year + 1}.toml`), "utf8"));
const SOLD = { row: "held", value: 3000, soldFor: 1000 };
const KEPT = { row: "held", value: 5000 };
const SOLD_AFTER_BUYING = { row: "bought", value: 4000, soldFor: 2500 };

const bookEnding = (product, date) => {
  const book = buildNewBook({ product, businessName: "Example Trader", yearEnd: product === "se" ? "2027-03-31" : "2027-04-05" });
  book.entityInformation[FIELD] = date;
  return book;
};

describe("the final date of trading in a book", () => {
  it.each(["se", "bst", "taxi"])("is a day of a %s book's year", (product) => {
    const { periodCoveredStart, periodCoveredEnd } = bookEnding(product, "2026-12-31").documentInfo;
    for (const day of ["2026-12-31", periodCoveredStart, periodCoveredEnd])
      expect(validateBook(bookEnding(product, day))).toEqual({ valid: true, errors: [], unknown: [] });
    for (const day of ["2026-03-31", "2027-04-06"]) {
      expect(validateBook(bookEnding(product, day)).errors).toEqual([
        `entityInformation: ${FIELD} is ${day}, outside the book's year ${periodCoveredStart} to ${periodCoveredEnd}`,
      ]);
    }
    expect(validateBook(bookEnding(product, "31/12/2026")).errors).toContain(`book/entityInformation/${FIELD} must match format "date"`);
  });

  it("belongs to no Company book", () => {
    const book = buildNewBook({ product: "ltd", businessName: "Example Limited", yearEnd: "2027-03-31" });
    book.entityInformation[FIELD] = "2026-12-31";
    expect(validateBook(book).errors).toEqual([expect.stringContaining('got diya-gl:product "Company"')]);
  });

  it("is in the saved book and in the book read back", async () => {
    const { book, lines } = traderBook("bst", [SOLD], "2026-12-31");
    const saved = writeBookJson(book, lines);
    const read = await readBookSource(new TextEncoder().encode(saved), "book.json");
    expect(read.book.entityInformation[FIELD]).toBe("2026-12-31");
    expect(writeBookJson(read.book, read.lines)).toBe(saved);
  });

  it.each(["bst", "taxi"])("puts the date on the %s workbook, which holds the sales with it or without", (product) => {
    const cellsOf = (date) => {
      const { book, lines } = traderBook(product, [SOLD, SOLD_AFTER_BUYING], date);
      return productModule(product).cellWrites(diyaGlToScenario(book, lines, product), 2026);
    };
    const [stated, unstated] = [cellsOf("2026-12-31"), cellsOf(undefined)];
    expect(Object.keys(stated["Business Details"]).filter((cell) => !(cell in unstated["Business Details"]))).toEqual(["N21"]);
    expect(stated["Fixed Assets"]).toEqual(unstated["Fixed Assets"]);
    const soldOn = toExcelSerial(2026, 9, 1);
    expect(unstated["Fixed Assets"]).toMatchObject(
      product === "bst" ? { O14: soldOn, P14: 1000, O67: soldOn, P67: 2500 } : { M7: soldOn, N7: 1000, M36: soldOn, N36: 2500 },
    );
  });

  it.each(["bst", "taxi"])("stays out of the next %s year, with the assets sold", (product) => {
    const { book, lines } = traderBook(product, [SOLD, KEPT, SOLD_AFTER_BUYING], "2026-12-31");
    const next = rollForward(book, lines, ratesOf(2027));
    expect(next.book.entityInformation).not.toHaveProperty(FIELD);
    expect(next.book.fixedAssets.map(({ assetID, taxWrittenDownValue }) => [assetID, taxWrittenDownValue])).toEqual([["A-2", 4300]]);
  });

  it("stays out of the next Self Employed year", async () => {
    const next = await rollForward(bookEnding("se", "2026-12-31"), [], ratesOf(2027));
    expect(next.book.entityInformation).not.toHaveProperty(FIELD);
  });

  it.each(["bst", "taxi"])("puts each %s sale's balance in its own pool of the annual submission", (product) => {
    const assets = [{ row: "heldCar", value: 5000, special: true, soldFor: 2000 }, SOLD, { row: "held", value: 2000, soldFor: 2600 }];
    const { book, lines } = traderBook(product, assets, "2026-12-31");
    const { allowances, adjustments } = buildSingleFileAnnualSubmission(book, lines, ratesOf(2026), product);
    expect(allowances).toMatchObject({ capitalAllowanceMainPool: 2000, capitalAllowanceSpecialRatePool: 3000 });
    expect(adjustments.balancingChargeOther).toBe(600);
  });

  it.each(["bst", "taxi"])("writes off a small %s pool and keeps the other", (product) => {
    const assets = [SOLD, { row: "held", value: 500 }, { row: "heldCar", value: 5000, special: true }];
    const { book, lines } = traderBook(product, assets, "2026-12-31");
    const cells = calculateFromDiyaGl(book, lines, product, ratesOf(2026), diyaGlToScenario(book, lines, product));
    expect(cells["SE Short"].D85).toBe(430);
    const next = rollForward(book, lines, ratesOf(2027));
    expect(next.book.fixedAssets.map(({ taxWrittenDownValue }) => taxWrittenDownValue)).toEqual([0, 4700]);
  });
});

describe("a workbook with a final date of trading typed on it", () => {
  it.each(["se", "bst", "taxi"])(
    "is told apart from one without it, and gives the same %s book",
    async (product) => {
      const opened = async (stated) => {
        const { name, bytes } = await workbookToOpen(product, { stated });
        const { book, lines, workbookSet } = await readBookSource(bytes, name, { products: PRODUCTS });
        return { stated: await statedFinalTradingDate(workbookSet, product), saved: writeBookJson(book, lines) };
      };
      const [typed, blank] = [await opened(true), await opened(false)];
      expect(typed.stated).toMatchObject({ sheet: "Business Details", date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
      expect(blank.stated).toBeNull();
      expect(typed.saved).toBe(blank.saved);
      expect(typed.saved).not.toContain(FIELD);
    },
    60000,
  );
});
