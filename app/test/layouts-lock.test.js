// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// layouts-lock.test.js — the cells that the importer reads stand where
// app/data/layouts.lock.json has them: today's templates have each one in its
// place with its words, and the importer reads none that the lock does not have.

import { describe, it, expect, beforeAll } from "vitest";
import { nodeResourceLoader } from "../lib/app-resources.js";
import { rewrittenWorkbook, withCell } from "./helpers/older-packages.js";
import {
  BUILD_COMMAND,
  committedLock,
  fixtureOfLayout,
  movedCells,
  READ_LAYOUTS,
  readsOfPackage,
  TODAYS_LAYOUTS,
  todaysWorkbooks,
  unlockedReads,
  workbooksOfFixture,
} from "../../scripts/build-layouts-lock.mjs";

const TIMEOUT = 60000;
const lock = committedLock();

it("has each layout that DIYA-GL reads, and no other", () => {
  expect(Object.keys(lock)).toEqual(READ_LAYOUTS.map(({ id }) => id));
});

describe.each(Object.entries(TODAYS_LAYOUTS))("today's %s templates", (product, layout) => {
  it(
    "have every cell of the lock in its place",
    async () => {
      expect(await movedCells(layout, await todaysWorkbooks(product, "blank"), lock)).toEqual([]);
    },
    TIMEOUT,
  );

  it.each(["small", "full"])(
    "give the importer no cell to read that the lock does not have, with the %s book",
    async (kind) => {
      const { all } = await readsOfPackage(product, await todaysWorkbooks(product, kind));
      expect(all.size).toBeGreaterThan(10);
      expect(unlockedReads(layout, all, lock)).toEqual([]);
    },
    TIMEOUT,
  );
});

describe.each(READ_LAYOUTS)("the fixture of $id", ({ id, product }) => {
  it(
    "gives the importer no cell to read that the lock does not have",
    async () => {
      const { all } = await readsOfPackage(product, await workbooksOfFixture(fixtureOfLayout(id)));
      expect(unlockedReads(id, all, lock)).toEqual([]);
    },
    TIMEOUT,
  );
});

// ── the lock can fail ──

const BST_TEMPLATE = "templates/bst/bst-excel.xlsx";

/** The workbooks of a book with no entries, on a Basic Sole Trader template with some of its sheets rewritten. */
async function onChangedTemplate(sheets) {
  const loader = nodeResourceLoader();
  const resources = {
    readText: loader.readText,
    readBinary: async (path) => {
      const bytes = await loader.readBinary(path);
      return path === BST_TEMPLATE ? rewrittenWorkbook(bytes, { sheets }) : bytes;
    },
  };
  return todaysWorkbooks("bst", "blank", { resources });
}

// A sheet with two neighbouring rows in each other's place, as a row put in between leaves them.
const withRowsSwapped = (upper, lower) => (xml) => {
  const rowOf = (number) => new RegExp(`<row r="${number}"[\\s\\S]*?</row>`).exec(xml)[0];
  const numbered = (row, from, to) =>
    row.replace(`<row r="${from}"`, `<row r="${to}"`).replace(new RegExp(`(<c r="[A-Z]+)${from}"`, "g"), `$1${to}"`);
  const [above, below] = [rowOf(upper), rowOf(lower)];
  return xml
    .replace(above, "\u0000")
    .replace(below, numbered(above, upper, lower))
    .replace("\u0000", numbered(below, lower, upper));
};

describe("a template that was changed", () => {
  const faultsOn = async (sheets) => movedCells("bst-2024", await onChangedTemplate(sheets), lock);

  it(
    "names the cell that moved, its layout, where its words are now, and the policy",
    async () => {
      const faults = await faultsOn({ "Debtors & Creditors": withRowsSwapped(3, 4) });
      const moved = faults.find((fault) => fault.startsWith('sheet "Debtors & Creditors", cell C3, of layout bst-2024: '));
      expect(moved).toContain('the lock has a typed cell with the words "Owed start year | Sales not yet received"');
      expect(moved).toMatch(/Those words are beside C4 now\.$/);
      expect(faults.at(-1)).toContain("A moved cell is a new layout");
      expect(faults.every((fault) => !fault.includes("SalesApr"))).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "names a cell whose words changed, and no other",
    async () => {
      const faults = await faultsOn({ PurchasesStock: withCell("B4", { text: "Stock bought" }) });
      expect(faults).toHaveLength(2);
      expect(faults[0]).toBe(
        'sheet "PurchasesStock", cell B4, of layout bst-2024: the lock has a typed cell with the words "Opening Stock", ' +
          'and the template has a typed cell with the words "Stock bought".',
      );
    },
    TIMEOUT,
  );

  it(
    "names a formula that became a typed cell",
    async () => {
      const faults = await faultsOn({ "Profit & Loss Acc": withCell("C22", { value: 1 }) });
      expect(faults).toHaveLength(2);
      expect(faults[0]).toMatch(/^sheet "Profit & Loss Acc", cell C22, .* the lock has a formula .* and the template has a typed cell /);
    },
    TIMEOUT,
  );
});

describe("a cell that the importer comes to read", () => {
  it("is named with the command that puts it in the lock", async () => {
    const { all } = await readsOfPackage("bst", await workbooksOfFixture(fixtureOfLayout("bst-2024")));
    const [sheetNames, entries] = Object.entries(lock["bst-2024"]["*"]).find(([names]) => names === "Income Tax");
    expect(entries.map(({ cells }) => cells)).toEqual(["E18"]);
    const older = { ...lock, "bst-2024": { "*": { ...lock["bst-2024"]["*"], [sheetNames]: [] } } };
    expect(unlockedReads("bst-2024", all, older)).toEqual([
      `sheet "Income Tax", cell E18, of layout bst-2024: the importer reads it and the lock does not have it. Run ${BUILD_COMMAND}.`,
    ]);
  });
});
