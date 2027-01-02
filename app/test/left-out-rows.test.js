// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// The rows that a person fills in a workbook are all read, past a blank row and
// with a sum typed for an amount, and a row that cannot be an entry is named
// with its place, its amount and the reason.

import { describe, it, expect, beforeAll } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { LEFT_OUT_REASONS, leftOutInWords, leftOutReason, leftOutReport } from "../lib/left-out-rows.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { agreementReport } from "../lib/workbook-agreement.js";
import { workbookSetFromZipBytes } from "../lib/workbook-set.js";
import { extractLines, statedFinalTradingDate } from "../lib/xlsx-exporter.js";
import { rewrittenWorkbook, withCell } from "./helpers/older-packages.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXPORT = resolve(ROOT, "app", "bin", "export.js");
const TIMEOUT = 60000;
const MAY = 45786; // 9 May 2025

const BOOKS = {
  bst: ["precision-code-ltd", "bst"],
  taxi: ["sp-sixty-driving"],
  se: ["precision-code-ltd", "advanced"],
  ltd: ["precision-code-ltd"],
};

// The columns of each block of rows that a person fills: the date, the name,
// the letter and the amount, the first row, and the last that the sheet adds up.
const BLOCKS = [
  ["bst", "sales", { sheet: "SalesMay", date: "A", name: "B", amount: "F", first: 4, last: 300 }],
  ["bst", "purchases", { sheet: "PurchasesMay", date: "A", name: "B", letter: ["E", "o"], amount: "G", first: 5, last: 300 }],
  ["taxi", "purchases", { sheet: "PurchasesMay", date: "A", name: "B", letter: ["D", "o"], amount: "F", first: 5, last: 204 }],
  ["se", "sales", { file: "Sales.xlsx", sheet: "May", date: "A", name: "B", letter: ["F", "a"], amount: "G", first: 5, last: 300 }],
  ["se", "purchases", { file: "Purchases.xlsx", sheet: "May", date: "A", name: "B", letter: ["F", "o"], amount: "G", first: 5, last: 300 }],
  ["se", "bank receipts", { file: "Bank.xlsx", sheet: "May", date: "A", name: "B", letter: ["E", "DR"], amount: "F", first: 6, last: 200 }],
  ["se", "bank payments", { file: "Bank.xlsx", sheet: "May", date: "O", name: "P", letter: ["S", "CR"], amount: "T", first: 6, last: 200 }],
  ["se", "cash receipts", { file: "Cash.xlsx", sheet: "May", date: "A", name: "B", letter: ["E", "DR"], amount: "F", first: 6, last: 200 }],
  ["se", "cash payments", { file: "Cash.xlsx", sheet: "May", date: "L", name: "M", letter: ["P", "CR"], amount: "Q", first: 6, last: 200 }],
  ["ltd", "sales", { file: "Sales.xlsx", sheet: "May", date: "A", name: "B", letter: ["E", "a"], amount: "F", first: 5, last: 300 }],
  [
    "ltd",
    "purchases",
    { file: "Purchases.xlsx", sheet: "May", date: "A", name: "B", letter: ["E", "o"], amount: "F", first: 5, last: 300 },
  ],
  ...["Currentaccount.xlsx", "Savingaccount.xlsx", "Creditcardaccount.xlsx"].flatMap((file) => [
    ["ltd", `${file} receipts`, { file, sheet: "May", date: "A", name: "B", letter: ["E", "DR"], amount: "F", first: 6, last: 200 }],
    ["ltd", `${file} payments`, { file, sheet: "May", date: "S", name: "T", letter: ["W", "CR"], amount: "X", first: 6, last: 200 }],
  ]),
  [
    "ltd",
    "cash receipts",
    { file: "Cashaccount.xlsx", sheet: "May", date: "A", name: "B", letter: ["E", "DR"], amount: "F", first: 6, last: 200 },
  ],
  [
    "ltd",
    "cash payments",
    { file: "Cashaccount.xlsx", sheet: "May", date: "P", name: "Q", letter: ["T", "CR"], amount: "U", first: 6, last: 200 },
  ],
];
const LETTERED = BLOCKS.filter(([, name, { letter }]) => letter && /^(sales|purchases)$/.test(name));

const blank = {};
beforeAll(async () => {
  for (const [product, example] of Object.entries(BOOKS)) {
    const { book } = loadDiyaGlData(resolve(ROOT, "examples", ...example));
    const { files } = await saveWorkbookFiles(book, []);
    blank[product] = Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes]));
  }
}, TIMEOUT);

// One sale, so that a package whose rows are all left out still has an entry.
const ANCHOR = {
  bst: { sheet: "SalesApr", cells: { A4: 45760, B4: "Anchor", F4: 10 } },
  taxi: { sheet: "PurchasesApr", cells: { A5: 45760, B5: "Anchor", D5: "o", F5: 10 } },
  se: { file: "Sales.xlsx", sheet: "Apr", cells: { A5: 45760, B5: "Anchor", F5: "a", G5: 10 } },
  ltd: { file: "Sales.xlsx", sheet: "Apr", cells: { A5: 45760, B5: "Anchor", E5: "a", F5: 10 } },
};

// The product's blank package with cells typed on one sheet, each a value or
// { formula, value }.
async function packageWith(product, { file, sheet, cells }) {
  const workbooks = { ...blank[product] };
  const type = async (name, tab, typed) => {
    const plain = Object.fromEntries(Object.entries(typed).map(([ref, content]) => [ref, content?.formula ? content.value : content]));
    const written = await applyCellWrites(Buffer.from(workbooks[name]), { [tab]: plain });
    const summed = Object.entries(typed).filter(([, content]) => content?.formula);
    workbooks[name] = await rewrittenWorkbook(written, {
      sheets: { [tab]: (xml) => summed.reduce((current, [ref, content]) => withCell(ref, content)(current), xml) },
    });
  };
  const only = Object.keys(workbooks)[0];
  const anchor = ANCHOR[product];
  await type(anchor.file ?? only, anchor.sheet, anchor.cells);
  await type(file ?? only, sheet, cells);
  const zip = new JSZip();
  for (const [name, bytes] of Object.entries(workbooks)) zip.file(name, bytes);
  return zip.generateAsync({ type: "uint8array" });
}

async function linesOf(product, typed) {
  const leftOut = [];
  const lines = await extractLines(await workbookSetFromZipBytes(await packageWith(product, typed)), product, undefined, leftOut);
  return { lines: lines.filter((line) => line.detailComment !== "Anchor" && line.sourceJournalID !== "journal"), leftOut };
}

const rowOf = ({ date, name, letter, amount }, row, { on = MAY, called = `Row ${row}`, paid, code = letter?.[1] }) => ({
  ...(on === null ? {} : { [`${date}${row}`]: on }),
  [`${name}${row}`]: called,
  ...(letter && code !== null ? { [`${letter[0]}${row}`]: code } : {}),
  ...(paid === null ? {} : { [`${amount}${row}`]: paid }),
});

const read = ({ lines }) => lines.map(({ detailComment, amount }) => [detailComment, amount]);

describe.each(BLOCKS)("%s %s", (product, _name, block) => {
  const { file, sheet, first, last } = block;
  const place = { file: file ?? expect.stringMatching(/\.xlsx$/), sheet };

  it(
    "reads each row past a blank one and past a total, a sum by its result, and the last row that the sheet adds up",
    async () => {
      const cells = {
        ...rowOf(block, first, { paid: 100 }),
        ...rowOf(block, first + 3, { paid: { formula: "150+50", value: 200 } }),
        ...rowOf(block, first + 4, { paid: 300 }),
        ...rowOf(block, first + 5, { paid: { formula: `SUM(${block.amount}${first}:${block.amount}${first + 4})`, value: 600 }, on: null }),
        ...rowOf(block, last, { paid: 400 }),
      };
      const found = await linesOf(product, { file, sheet, cells });
      expect(read(found)).toEqual([
        [`Row ${first}`, 100],
        [`Row ${first + 3}`, 200],
        [`Row ${first + 4}`, 300],
        [`Row ${last}`, 400],
      ]);
      expect(found.leftOut).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "names a row that cannot be an entry, with its place, its amount and the reason",
    async () => {
      const cells = {
        ...rowOf(block, first, { paid: 40, on: null }),
        ...rowOf(block, first + 1, { paid: null }),
        ...rowOf(block, first + 2, { paid: 50, on: "9th of May?" }),
        ...rowOf(block, first + 3, { paid: "about 60" }),
        ...rowOf(block, first + 5, { paid: 70 }),
        ...rowOf(block, last + 1, { paid: 80 }),
      };
      const found = await linesOf(product, { file, sheet, cells });
      expect(read(found)).toEqual([[`Row ${first + 5}`, 70]]);
      expect(found.leftOut).toEqual([
        { ...place, row: first, amount: 40, code: "no-date", values: {} },
        { ...place, row: first + 1, amount: null, code: "no-amount", values: {} },
        { ...place, row: first + 2, amount: 50, code: "date-not-a-date", values: { typed: "9th of May?" } },
        { ...place, row: first + 3, amount: null, code: "amount-not-a-number", values: { typed: "about 60" } },
        { ...place, row: last + 1, amount: 80, code: "below-last-row", values: { lastRow: last } },
      ]);
    },
    TIMEOUT,
  );
});

describe.each(LETTERED)("a letter on the %s %s that the chart does not have", (product, name, block) => {
  const { file, sheet, first } = block;

  it(
    "still counts, on the account for such rows, and is named",
    async () => {
      const cells = { ...rowOf(block, first, { paid: 40, code: "zz" }), ...rowOf(block, first + 1, { paid: 50 }) };
      const { lines, leftOut } = await linesOf(product, { file, sheet, cells });
      const account =
        name === "sales" ? "sales-product-a" : product === "bst" || product === "taxi" ? "other-expenses" : "other-direct-costs";
      expect(lines.map(({ amount }) => amount)).toEqual([40, 50]);
      expect(lines[0].accountMainID).toBe(account);
      expect(leftOut).toEqual([
        {
          file: file ?? expect.stringMatching(/\.xlsx$/),
          sheet,
          row: first,
          amount: 40,
          code: "unknown-letter",
          values: { letter: "zz", account: name === "sales" ? "first-kind-of-sale" : account },
          counted: true,
        },
      ]);
    },
    TIMEOUT,
  );
});

describe("a Taxi Driver's week of sales", () => {
  it(
    "takes a day's fares, miles and other income typed as sums, and leaves out the week's own total",
    async () => {
      const cells = {
        D5: { formula: "40+2", value: 42 },
        E5: { formula: "150+50", value: 200 },
        F5: { formula: "5*5", value: 25 },
        E9: 60,
      };
      const { lines, leftOut } = await linesOf("taxi", { sheet: "SalesMay", cells });
      expect(lines.map(({ amount, measurableQuantity }) => [amount, measurableQuantity])).toEqual([
        [200, 42],
        [25, undefined],
        [60, undefined],
      ]);
      expect(leftOut).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "keeps the name typed beside the printed words of the rental and other-income rows",
    async () => {
      const cells = { C6: "Renter One", E6: 300, C7: "Example Payer", F7: 25, E17: 280 };
      const { lines, leftOut } = await linesOf("taxi", { sheet: "SalesApr", cells });
      expect(lines.map(({ amount, detailComment, lineItemComment }) => [amount, detailComment, lineItemComment])).toEqual([
        [300, "Rental due", "Renter One"],
        [25, "Any other income", "Example Payer"],
        [280, "Rental due", undefined],
      ]);
      expect(leftOut).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "names a figure with no day, and one below the last week",
    async () => {
      const { leftOut } = await linesOf("taxi", { sheet: "SalesMay", cells: { E5: 100, E90: 30 } });
      expect(leftOut).toEqual([
        {
          file: expect.any(String),
          sheet: "SalesMay",
          row: 90,
          amount: 30,
          code: "below-last-row",
          values: { lastRow: expect.any(Number) },
        },
      ]);
    },
    TIMEOUT,
  );
});

describe("miles typed as a sum", () => {
  it.each([
    ["bst", { sheet: "PurchasesMay", cells: { A5: MAY, B5: "Miles", F5: { formula: "60+40", value: 100 } } }],
    ["taxi", { sheet: "PurchasesMay", cells: { A5: MAY, B5: "Miles", E5: { formula: "60+40", value: 100 } } }],
    ["se", { file: "Purchases.xlsx", sheet: "May", cells: { A5: MAY, B5: "Miles", D5: { formula: "60+40", value: 100 } } }],
  ])(
    "are claimed on a %s purchases row",
    async (product, typed) => {
      const { lines, leftOut } = await linesOf(product, typed);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ documentType: "mileage-log", measurableQuantity: 100, amount: 45 });
      expect(leftOut).toEqual([]);
    },
    TIMEOUT,
  );
});

describe("what a caller is told", () => {
  const typed = { sheet: "PurchasesMay", cells: { A5: MAY, B5: "Hill", E5: "zz", G5: 40, B7: "Dale", E7: "o", G7: 1234.5 } };
  const REPORT = [
    "1 row of the workbook is left out. 1 row counts in a general account, because the letter is missing or unknown.",
    expect.stringMatching(/^ {2}\S+\.xlsx, sheet PurchasesMay, row 7, £1,234\.50: it has no date$/),
    expect.stringMatching(/^ {2}\S+\.xlsx, sheet PurchasesMay, row 5, £40\.00: its letter is "zz"/),
  ];

  it(
    "is the same list from the reader, the export command and extract_book",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "left-out-rows-"));
      try {
        const path = join(dir, "book.zip");
        writeFileSync(path, await packageWith("bst", typed));
        const source = await readBookSource(await packageWith("bst", typed), "book.zip", { products: PRODUCTS });
        expect(source.leftOut.map(({ sheet, row, amount }) => [sheet, row, amount])).toEqual(
          expect.arrayContaining([
            ["PurchasesMay", 5, 40],
            ["PurchasesMay", 7, 1234.5],
          ]),
        );
        expect(leftOutReport(source.leftOut)).toEqual(expect.arrayContaining(REPORT));

        const ran = spawnSync(process.execPath, [EXPORT, "--file", path, "--output-dir", join(dir, "out")], { encoding: "utf8" });
        for (const line of leftOutReport(source.leftOut)) expect(ran.stderr).toContain(line);

        const told = await TOOLS.extract_book.handler(createSession(), { path });
        expect(told.leftOut).toEqual(source.leftOut.map((entry) => ({ ...entry, reason: leftOutReason(entry) })));
        expect(told.leftOutSummary).toBe(REPORT[0]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  // view serves until it is stopped, so each command is read until it says the last line expected.
  async function saidBy(args, last) {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let said = "";
    const ended = new Promise((resolvePromise) => child.on("close", resolvePromise));
    for await (const chunk of child.stderr) {
      said += chunk;
      if (said.includes(last)) break;
    }
    child.kill();
    await ended;
    return said;
  }

  it.each([
    ["link", (path) => [path]],
    ["view", (path) => [path, "--no-open"]],
    ["write-workbook", (path, out) => ["--file", path, "--output-dir", out]],
    ["roll-forward", (path, out) => ["--data", path, "--output-dir", out]],
  ])(
    "is printed by %s, before the comparison of the accounts",
    async (command, argsFor) => {
      const dir = mkdtempSync(join(tmpdir(), "left-out-rows-"));
      try {
        const path = join(dir, "book.zip");
        writeFileSync(path, await packageWith("bst", typed));
        const { leftOut, agreement } = await readBookSource(await packageWith("bst", typed), "book.zip", { products: PRODUCTS });
        const expected = [...leftOutReport(leftOut), ...agreementReport(agreement)];
        expect(expected.length).toBeGreaterThan(3);
        const script = resolve(dirname(EXPORT), `${command}.js`);
        const said = await saidBy([script, ...argsFor(path, join(dir, "out"))], `${expected.at(-1)}\n`);
        expect(said).toContain(`${expected.join("\n")}\n`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  it("is nothing for a workbook whose rows are all read", () => {
    expect(leftOutInWords([])).toBe("");
    expect(leftOutReport([])).toEqual([]);
  });
});

describe("a final date of trading typed as words", () => {
  it.each([
    ["bst", { sheet: "Business Details", cells: { N21: "31 December 2025" } }, 21],
    ["taxi", { sheet: "Business Details", cells: { N21: "31 December 2025" } }, 21],
    ["se", { file: "Financialaccounts.xlsx", sheet: "Business Details", cells: { N24: "31 December 2025" } }, 24],
  ])(
    "is named in the %s list",
    async (product, typed, row) => {
      const bytes = await packageWith(product, typed);
      expect(await statedFinalTradingDate(await workbookSetFromZipBytes(bytes), product)).toMatchObject({
        row,
        words: "31 December 2025",
      });
      const { leftOut } = await readBookSource(bytes, "book.zip", { products: PRODUCTS });
      expect(leftOut).toEqual([
        {
          file: expect.any(String),
          sheet: "Business Details",
          row,
          amount: null,
          code: "final-trading-date-not-a-date",
          values: { typed: "31 December 2025" },
        },
      ]);
    },
    TIMEOUT,
  );
});

describe("the sentence of a reason on the books page", () => {
  const SHELL = readFileSync(resolve(ROOT, "web", "diya-gl.co.uk", "public", "shell.js"), "utf8");
  const between = (from, to) => SHELL.slice(SHELL.indexOf(from), SHELL.indexOf(to, SHELL.indexOf(from)));
  const source = between("  function textForReader(", "  // The reason has a row of its own");
  const onPage = (siteText) => new Function("siteText", "fmtDate", `${source}\nreturn leftOutReason;`)(siteText, (date) => date);
  const VALUES = {
    lastRow: 300,
    typed: "soon",
    column: "D",
    caption: "Rental due",
    letter: "zz",
    account: "other-direct-costs",
    date: "2025-12-31",
  };

  it.each(Object.keys(LEFT_OUT_REASONS))("is the one of the commands for %s", (code) => {
    const english = leftOutReason({ code, values: VALUES });
    expect(english).not.toContain("undefined");
    expect(onPage(undefined)({ code, values: VALUES })).toBe(english.charAt(0).toUpperCase() + english.slice(1));
  });

  it("is asked for by its code, with its values, where the page has another language", () => {
    const asked = [];
    const inWelsh = onPage((id, _english, values) => (asked.push([id, values]), `<${id}>`));
    expect(inWelsh({ code: "unknown-letter", values: { letter: "zz", account: "other-expenses" } })).toBe(
      "<diya-gl.left-out.unknown-letter>",
    );
    expect(asked).toEqual([
      ["diya-gl.left-out.account-other-expenses", {}],
      ["diya-gl.left-out.unknown-letter", { letter: "zz", account: "<diya-gl.left-out.account-other-expenses>" }],
    ]);
  });
});
