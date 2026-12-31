// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// older-allowance-boxes.recalc.spec.js — an older Self Employed sheet works
// out two allowance boxes from the fixed asset Schedule. LibreOffice gives
// them their figures here, and the book read back leaves both out, because it
// holds the assets that they come from.

import { describe, it, expect } from "vitest";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rmSync } from "node:fs";
import JSZip from "jszip";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { HUB_WORKBOOK, recalculateSet, sheetCells } from "../lib/workbook-recalc.js";
import { FIXTURE_BOOKS, RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";
import { OLDER_ALLOWANCE_FORMULAS, rewrittenWorkbook, withCell } from "./helpers/older-packages.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "target", "workbook-recalc", "se", "older-allowance-boxes");

describe.runIf(RUN_PRODUCTS.includes("se"))("the allowance boxes of an older Self Employed package", () => {
  it("are worked out by the sheet and not stated by the book", async () => {
    const { book, lines } = loadDiyaGlData(join(ROOT, FIXTURE_BOOKS.se));
    const { files } = await saveWorkbookFiles(book, lines);
    const workbooks = Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes]));
    workbooks[HUB_WORKBOOK] = await rewrittenWorkbook(workbooks[HUB_WORKBOOK], {
      sheets: {
        "SE Full": (xml) =>
          withCell("O139", { formula: OLDER_ALLOWANCE_FORMULAS.O139 })(withCell("D152", { formula: OLDER_ALLOWANCE_FORMULAS.D152 })(xml)),
      },
    });

    rmSync(OUT, { recursive: true, force: true });
    const recalculated = await recalculateSet(workbooks, OUT);
    const schedule = await sheetCells(recalculated["Fixedassets.xlsx"]);
    const carAllowances = [38, 39, 40, 41, 42, 91, 92, 93, 94, 95].reduce(
      (total, row) => total + (Number(schedule.get(`Schedule!R${row}`)?.value) || 0),
      0,
    );
    const box = (await sheetCells(recalculated[HUB_WORKBOOK])).get("SE Full!D152");
    expect(carAllowances).toBeGreaterThan(0);
    expect(box.formula).toContain("Schedule");
    expect(box.value).toBeCloseTo(carAllowances, 2);

    const zip = new JSZip();
    for (const [name, bytes] of Object.entries(recalculated)) zip.file(name, bytes);
    const read = await readBookSource(await zip.generateAsync({ type: "uint8array" }), "package.zip", { products: PRODUCTS });
    const allowances = read.book.tax.selfEmployment.allowances ?? {};
    expect(allowances).not.toHaveProperty("zeroEmissionsCarAllowance");
    expect(allowances).not.toHaveProperty("electricChargePointAllowance");
  }, 900000);
});
