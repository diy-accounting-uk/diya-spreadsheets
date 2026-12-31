// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-agreement-recalc.test.js — workbooks that LibreOffice worked out,
// read back: one with a cost of its accounts typed over is reported, and a
// package that was behind its sales file agrees once all its files are worked
// out together. A package with wages typed in its accounts agrees with them.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites, hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { HUB_WORKBOOK as HUB, recalculateSet } from "../lib/workbook-recalc.js";
import { exampleFiles, openable, withCostTypedOver, withSaleChangedLater } from "./helpers/typed-over-accounts.js";

const EXPORT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "export.js");
const describeCalc = hasLibreOffice() ? describe : describe.skip;

async function agreementOf(files) {
  const { name, bytes } = await openable(files);
  return (await readBookSource(bytes, name, { products: PRODUCTS })).agreement;
}
const shown = ({ figures }) => figures.map(({ name, workbook, ours }) => [name, workbook.toFixed(2), ours.toFixed(2)]);

describeCalc("a workbook that LibreOffice worked out", () => {
  let dir;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "workbook-agreement-recalc-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["bst", "taxi", "se", "ltd"])(
    "names the figures that a cost typed over in the %s accounts moves",
    { timeout: 600000 },
    async (product) => {
      const typed = await withCostTypedOver(product);
      const recalculated = await recalculateSet(typed, join(dir, `typed-${product}`));
      const agreement = await agreementOf(recalculated);
      expect(agreement.state).toBe("differs");
      expect(shown(agreement)).toEqual(shown(await agreementOf(typed)));

      const { name, bytes } = await openable(recalculated);
      const path = join(dir, `${product}-${name}`);
      writeFileSync(path, bytes);
      const ran = spawnSync(process.execPath, [EXPORT, "--file", path, "--output-dir", join(dir, `book-${product}`)], { encoding: "utf8" });
      expect(ran.stderr).toMatch(/^ {2}Expenses: workbook £[\d,.]+, worked out £[\d,.]+ \(differs\), /m);
      expect(ran.status).toBe(4);
      const told = await TOOLS.extract_book.handler(createSession(), { path });
      expect(told.agreement.figures.map(({ workbook, ours }) => [workbook, ours])).toEqual(
        agreement.figures.map(({ workbook, ours }) => [workbook, ours]),
      );
    },
  );

  it.concurrent.each([
    ["se", "Wagesinterface", { C6: 9000, D6: 1200, E6: 500, F6: 40, H6: 1100 }],
    ["ltd", "WagesInterface", { C6: 9000, D6: 1200, E6: 500, F6: 40, H6: 1100, C19: 4000, D19: 300, E19: 100, F19: 0, H19: 450 }],
  ])("agrees with the %s accounts that a person typed wages in", { timeout: 600000 }, async (product, sheet, wages) => {
    const files = exampleFiles(product);
    const typed = { ...files, [HUB]: await applyCellWrites(files[HUB], { [sheet]: wages }) };
    const agreement = await agreementOf(await recalculateSet(typed, join(dir, `wages-${product}`)));
    expect(agreement.state).toBe("agrees");
    const profit = ({ figures }) => figures.find(({ name }) => name === "Profit before tax").workbook;
    expect(profit(agreement)).toBeLessThan(profit(await agreementOf(files)));
  });

  it.concurrent("agrees again once a package behind its sales file is worked out", { timeout: 600000 }, async () => {
    const behind = await withSaleChangedLater("se");
    expect((await agreementOf(behind)).state).toBe("not-worked-out");
    const together = await agreementOf(await recalculateSet(behind, join(dir, "together")));
    expect(together.state).toBe("agrees");
    expect(together.figures[0].workbook).toBeGreaterThan((await agreementOf(exampleFiles("se"))).figures[0].workbook);
  });
});
