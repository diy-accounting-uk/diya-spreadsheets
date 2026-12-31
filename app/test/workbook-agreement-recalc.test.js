// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-agreement-recalc.test.js — workbooks that LibreOffice worked out,
// read back: one with a cost of its accounts typed over is reported, and a
// package that was behind its sales file agrees once all its files are worked
// out together.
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
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { recalculateSet } from "../lib/workbook-recalc.js";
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

  it.concurrent("agrees again once a package behind its sales file is worked out", { timeout: 600000 }, async () => {
    const behind = await withSaleChangedLater("se");
    expect((await agreementOf(behind)).state).toBe("not-worked-out");
    const together = await agreementOf(await recalculateSet(behind, join(dir, "together")));
    expect(together.state).toBe("agrees");
    expect(together.figures[0].workbook).toBeGreaterThan((await agreementOf(exampleFiles("se"))).figures[0].workbook);
  });
});
