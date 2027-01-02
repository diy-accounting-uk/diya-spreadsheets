// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// What the payroll of a workbook holds and its book does not in the same way
// is said by the command and by the assistant, and a whole package says nothing.

import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { NOT_CARRIED_SENTENCES, notCarriedInWords, notCarriedReport, notCarriedSentence, notCarriedToShow } from "../lib/not-carried.js";
import { PRODUCTS } from "../lib/products.js";
import { withPayrollPoints } from "./helpers/payroll-points.js";
import { exampleFiles, openable } from "./helpers/typed-over-accounts.js";

const EXPORT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "export.js");
const TIMEOUT = 120000;

const entry = (code, values, difference, row = 4) => ({
  path: "lines[payroll].diya-gl:incomeTax",
  file: "Financialaccounts.xlsx",
  sheet: "WagesInterface",
  row,
  code,
  values,
  difference,
});
const KIND = entry("statutory-pay-kind", { typed: "SMP ", amount: 700 }, 0);
const TYPED = entry("wages-off-the-schedule", { month: "2025-04", inWorkbook: 0, inBook: 275 }, 275);

describe("the words of what a book does not hold as its workbook does", () => {
  it("are one sentence for each code, with its figures in pounds and its month in words", () => {
    const values = { typed: "SMP ", amount: 700, month: "2025-04", inWorkbook: -1000, inBook: 0, name: "Dee Director" };
    const sentences = Object.keys(NOT_CARRIED_SENTENCES).map((code) => notCarriedSentence({ code, values }));
    for (const sentence of sentences) expect(sentence).not.toMatch(/undefined|[{}]/);
    expect(sentences[1]).toContain("The employees' wages of April 2025 are -£1,000.00 in the workbook");
  });

  it("put an entry with no difference in money last, and leave out what no package has a cell for", () => {
    const noCell = { path: "employees[].gender", reason: "The Payslips Employee block has no cell for gender." };
    expect(notCarriedToShow([noCell, KIND, TYPED])).toEqual([TYPED, KIND]);
    expect(notCarriedToShow(undefined)).toEqual([]);
    expect([notCarriedInWords([]), notCarriedInWords([KIND])]).toEqual(["", "The payroll of the workbook has 1 point to look at."]);
  });

  it("are ten lines at the most", () => {
    const many = (count) => notCarriedReport(Array.from({ length: count }, (_, index) => ({ ...TYPED, row: 4 + index })));
    expect(many(0)).toEqual([]);
    expect(many(9)).toHaveLength(10);
    expect(many(9).at(-1)).toContain("row 12: The wages of April 2025");
    expect(many(12)).toHaveLength(10);
    expect(many(12)[0]).toBe("The payroll of the workbook has 12 points to look at.");
    expect(many(12).at(-1)).toBe("  and 4 more");
  });
});

describe.each(["se", "ltd"])("a %s package", (product) => {
  it(
    "is said the same by the command and by extract_book",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "not-carried-"));
      try {
        const { name, bytes } = await openable(await withPayrollPoints(product));
        const path = join(dir, name);
        writeFileSync(path, bytes);
        const shown = notCarriedToShow((await readBookSource(bytes, name, { products: PRODUCTS })).notCarried);
        expect(shown.map(({ code, sheet, row }) => [code, sheet, row])).toEqual([
          ["wages-off-the-schedule", product === "ltd" ? "WagesInterface" : "Wagesinterface", 5],
          ["statutory-pay-kind", "Apr", 51],
        ]);

        const ran = spawnSync(process.execPath, [EXPORT, "--file", path, "--output-dir", join(dir, "out")], { encoding: "utf8" });
        expect(ran.stderr).toContain(notCarriedReport(shown).join("\n"));

        const told = await TOOLS.extract_book.handler(createSession(), { path });
        expect(told.notCarried).toEqual(shown.map((one) => ({ ...one, reason: notCarriedSentence(one) })));
        expect(told.notCarriedSummary).toBe("The payroll of the workbook has 2 points to look at.");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  it(
    "says nothing when it is whole",
    async () => {
      const { name, bytes } = await openable(exampleFiles(product));
      const { notCarried } = await readBookSource(bytes, name, { products: PRODUCTS });
      expect(notCarriedToShow(notCarried)).toEqual([]);
    },
    TIMEOUT,
  );
});
