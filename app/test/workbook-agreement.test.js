// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-agreement.test.js — the accounts a workbook was saved with against
// the figures worked out from its entries: what the reader, the commands and
// the assistant tool say of a workbook that agrees, one that differs, one whose
// accounts file is behind its other files, and one with nothing to compare.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { readBookSource, writeBookJson } from "../lib/diya-gl-interchange.js";
import { AGREEMENT_FIGURES, agreementInWords, agreementReport, differingFigures, workbookAgreement } from "../lib/workbook-agreement.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { buildSheetMap } from "../lib/xlsx-parts.js";
import {
  TYPED_COST,
  exampleFiles,
  openable,
  withCostTypedOver,
  withErrorIn,
  withInterestAnswer,
  withSaleChangedLater,
  withSaleWrittenAlone,
} from "./helpers/typed-over-accounts.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ALL = ["bst", "taxi", "se", "ltd"];
const BST_FILE = TYPED_COST.bst.file;

async function read(files) {
  const { name, bytes } = await openable(files);
  return readBookSource(bytes, name, { products: PRODUCTS });
}

const differing = (agreement) => differingFigures(agreement).map(({ name }) => name);

// A workbook as a program that works nothing out saves it: the sums of the sheet, and no figure beside them.
async function withoutSavedFigures(bytes, sheets) {
  const zip = await JSZip.loadAsync(bytes);
  const paths = await buildSheetMap(zip);
  for (const sheet of sheets) {
    const xml = await zip.file(paths.get(sheet)).async("string");
    zip.file(paths.get(sheet), xml.replace(/(<c [^>]*>(?:(?!<\/c>).)*?(?:<f[^>]*\/>|<\/f>))<v>[^<]*<\/v>/gs, "$1"));
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("the accounts of a workbook against the figures worked out from its entries", () => {
  it.each(ALL)("compares cells that the %s report carries, each once", (product) => {
    const reported = new Set(PRODUCTS[product].CELL_MAP.map(([sheet, cell]) => `${sheet}!${cell}`));
    const compared = AGREEMENT_FIGURES[product].map(([, sheet, cell]) => `${sheet}!${cell}`);
    expect(compared.filter((cell) => !reported.has(cell))).toEqual([]);
    expect(new Set(compared).size).toBe(compared.length);
  });

  it.each(ALL)("the %s example agrees to the penny", { timeout: 60000 }, async (product) => {
    const { agreement } = await read(exampleFiles(product));
    expect(agreement.state).toBe("agrees");
    expect(agreement.figures.length).toBe(AGREEMENT_FIGURES[product].length);
    for (const { name, workbook, ours, file } of agreement.figures) {
      expect(Math.abs(workbook - ours), name).toBeLessThan(0.005);
      expect(file).toBe(TYPED_COST[product].file);
    }
    expect(agreement.figures[0].workbook).toBeGreaterThan(0);
  });

  it.each(ALL)(
    "a cost typed over in the %s accounts differs in the expenses, the profit and the tax",
    { timeout: 60000 },
    async (product) => {
      const before = (await read(exampleFiles(product))).agreement;
      const { agreement } = await read(await withCostTypedOver(product));
      expect(agreement.state).toBe("differs");
      expect(differing(agreement)).toEqual(
        before.figures.map(({ name }) => name).filter((name) => !/^(Turnover|Cost of sales|Other direct costs)$/.test(name)),
      );
      expect(agreement.figures.map(({ ours }) => ours)).toEqual(before.figures.map(({ ours }) => ours));
      expect(agreementInWords(agreement)).toMatch(
        /^Your workbook shows a profit of £[\d,]+\.\d\d\. We work it out as a profit of £[\d,]+\.\d\d\. \d other figures differ too\. This book uses the figures worked out from the entries\. Look for an amount typed over a formula in the accounts, or a row that was left out\. The workbook is unchanged\.$/,
      );
    },
  );

  it.each([
    [0.01, "agrees", []],
    [0.02, "differs", ["Turnover"]],
  ])("a figure £%d out %s", async (out, state, names) => {
    const typed = await applyCellWrites(exampleFiles("bst")[BST_FILE], { "Profit & Loss Acc": { C4: 409180 + out } });
    const { agreement } = await read({ [BST_FILE]: typed });
    expect([agreement.state, differing(agreement)]).toEqual([state, names]);
  });

  it.each(["se", "ltd"])("a %s package whose sales file was saved after its accounts file says so", { timeout: 60000 }, async (product) => {
    const { agreement } = await read(await withSaleChangedLater(product));
    expect(agreement.state).toBe("not-worked-out");
    expect(differing(agreement)).toEqual([]);
    expect(agreementReport(agreement)).toEqual([
      "The accounts in the workbook were not compared, because the workbook was not worked out since the last change. " +
        "Open all the files together in your spreadsheet program, let it update the links, and save them, then read it again.",
    ]);
  });

  it.each(ALL)(
    "a %s package with a sale that a program wrote, and nothing worked out, is no difference",
    { timeout: 60000 },
    async (product) => {
      const { agreement } = await read(await withSaleWrittenAlone(product));
      expect(agreement.figures[0].ours).toBeGreaterThan(agreement.figures[0].workbook);
      expect([agreement.state, differing(agreement)]).toEqual(["not-worked-out", []]);
    },
  );

  describe("the tax that a Company workbook adds to its bank interest", () => {
    const START =
      /^Your workbook shows a profit of .* We work it out as a profit of .* 2 other figures differ too\. This book uses the figures worked out from the entries\. /;
    const GENERAL = "Look for an amount typed over a formula in the accounts, or a row that was left out.";

    it.each([
      ["an older package with no X", { older: true, answer: "" }, "is not marked X", "type X in OpenAccounts!P8"],
      ["today's package with an X", { older: false, answer: "X" }, "is marked X", "clear OpenAccounts!P8"],
    ])("%s names the tax, its cell and what to type", { timeout: 60000 }, async (_, asked, because, change) => {
      const { agreement } = await read(await withInterestAnswer(asked));
      expect(agreement.causes).toEqual({
        interestTax: {
          amount: 64.51,
          file: "Financialaccounts.xlsx",
          sheet: "TrialBalance",
          cell: "EH58",
          answer: { sheet: "OpenAccounts", cell: "P8", type: asked.older ? "X" : "" },
        },
        unread: [],
        explainsAll: true,
      });
      const said = agreementInWords(agreement);
      expect(said).toMatch(START);
      expect(said.replace(START, "")).toBe(
        `The workbook added £64.51 of tax to the bank interest, in TrialBalance!EH58 of Financialaccounts.xlsx, because OpenAccounts!P8 ${because}. ` +
          `A bank pays a company its interest with no tax taken off, so ${change} and save the workbook. Then the two agree. The workbook is unchanged.`,
      );
      expect(agreementReport(agreement)[0]).toBe(said);
      const profit = agreement.figures.find(({ name }) => name === "Profit before tax");
      expect(profit.workbook - profit.ours).toBeCloseTo(64.51, 2);
    });

    it.each([
      ["an older package with an X", { older: true, answer: "X" }],
      ["today's package with no X", { older: false, answer: "" }],
    ])("%s agrees", { timeout: 60000 }, async (_, asked) => {
      const { agreement } = await read(await withInterestAnswer(asked));
      expect(agreement.state).toBe("agrees");
      expect(agreement).not.toHaveProperty("causes");
    });

    it("stands beside the general advice when a cost is typed over too", { timeout: 60000 }, async () => {
      const typed = await withCostTypedOver("ltd", await withInterestAnswer({ older: true, answer: "" }));
      const { agreement } = await read(typed);
      expect(agreement.causes).toMatchObject({ interestTax: { amount: 64.51 }, explainsAll: false });
      expect(agreementInWords(agreement)).toContain(`and save the workbook. That is not the whole difference. ${GENERAL} The workbook`);
    });

    it("is not named for a cost typed over in a package that adds none", { timeout: 60000 }, async () => {
      const { agreement } = await read(await withCostTypedOver("ltd", await withInterestAnswer({ older: true, answer: "X" })));
      expect(agreement.state).toBe("differs");
      expect(agreement).not.toHaveProperty("causes");
      expect(agreementInWords(agreement)).toContain(`entries. ${GENERAL}`);
    });

    it("is nothing in an older package with no interest", { timeout: 60000 }, async () => {
      const { book, lines } = await read(exampleFiles("ltd"));
      const noInterest = lines.filter((line) => line["diya-gl:bankCode"] !== "K");
      expect(noInterest.length).toBeLessThan(lines.length);
      const { files } = await saveWorkbookFiles(book, noInterest);
      const workbooks = Object.fromEntries(files.filter(({ name }) => name.endsWith(".xlsx")).map(({ name, bytes }) => [name, bytes]));
      const { agreement } = await read(await withInterestAnswer({ older: true, answer: "" }, workbooks));
      expect(agreement.state).toBe("agrees");
    });
  });

  describe("an amount that the workbook asks for and a book has no place for", () => {
    const withAnswer = async (product, sheet, cell, amount) => {
      const files = exampleFiles(product);
      const { file } = TYPED_COST[product];
      return { ...files, [file]: await applyCellWrites(files[file], { [sheet]: { [cell]: amount } }) };
    };

    it.each([
      ["bst", "Business Details", "D29", "losses brought forward"],
      ["bst", "Business Details", "O29", "goods and services for your own use"],
      ["bst", "SE Short", "O38", "other business income"],
      ["taxi", "Business Details", "D29", "losses brought forward"],
      ["taxi", "Business Details", "O29", "goods and services for your own use"],
      ["taxi", "SE Short", "O38", "other business income"],
      ["ltd", "OpenAccounts", "Q5", "losses brought forward"],
    ])("%s %s!%s is named as %s", { timeout: 60000 }, async (product, sheet, cell, name) => {
      const { agreement } = await read(await withAnswer(product, sheet, cell, 500));
      const { file } = TYPED_COST[product];
      expect(agreement.causes).toEqual({ unread: [{ name, amount: 500, file, sheet, cell }], explainsAll: true });
      expect(agreementInWords(agreement)).toContain(
        `worked out from the entries. The workbook counts £500.00 of ${name}, in ${sheet}!${cell}, and this book has no place for it. The workbook is unchanged.`,
      );
    });
  });

  describe("a figure that shows an error", () => {
    const LOOK_FOR = "For the error, look for words typed where an amount goes, or a row, a sheet or a file that was deleted.";
    const EACH = ALL.flatMap((product) => AGREEMENT_FIGURES[product].map(([name, sheet, cell]) => [product, name, sheet, cell]));

    it.concurrent.each(EACH)("%s %s, in %s!%s, does not agree", { timeout: 120000 }, async (product, name, sheet, cell) => {
      const { agreement } = await read(await withErrorIn(product, sheet, cell));
      expect(agreement.state).toBe("differs");
      expect(agreement.figures.find((figure) => figure.name === name)).toMatchObject({ workbook: null, error: "#DIV/0!", sheet, cell });
      expect(differing(agreement)).toContain(name);
      const said = agreementInWords(agreement);
      expect(said).toMatch(/The workbook shows an error in /);
      expect(said).toContain(`${sheet}!${cell} (#DIV/0!)`);
      expect(said).toContain("This book uses the figures worked out from the entries.");
      expect(said).toContain(LOOK_FOR);
      expect(agreementReport(agreement).join("\n")).toContain(`  ${name}: workbook #DIV/0!, worked out £`);
    });

    it("from words typed where an amount goes is named by its cell, and nothing else is blamed", { timeout: 60000 }, async () => {
      const files = exampleFiles("bst");
      const words = await applyCellWrites(files[BST_FILE], { "SE Short": { O38: "none" } });
      const { agreement } = await read({ [BST_FILE]: words });
      expect(agreementInWords(agreement)).toBe(
        `The workbook shows an error in Income Tax!E18 (#VALUE!). This book uses the figures worked out from the entries. ${LOOK_FOR} The workbook is unchanged.`,
      );
    });

    it("stands beside a figure that differs", { timeout: 60000 }, async () => {
      const typed = await withCostTypedOver("bst", await withErrorIn("bst", "Income Tax", "E18"));
      const said = agreementInWords((await read(typed)).agreement);
      expect(said).toMatch(
        /^Your workbook shows a profit of .* 1 other figure differs too\. The workbook shows an error in Income Tax!E18 \(#DIV\/0!\)\. This book uses /,
      );
      expect(said).toContain(
        "Look for an amount typed over a formula in the accounts, or a row that was left out. For the error, look for",
      );
    });
  });

  it("a workbook with no saved figures is not compared, and one figure without a saved value is not a difference", async () => {
    const bytes = exampleFiles("bst")[BST_FILE];
    const none = (await read({ [BST_FILE]: await withoutSavedFigures(bytes, ["Profit & Loss Acc", "Income Tax"]) })).agreement;
    expect(none.state).toBe("not-compared");
    expect(none.figures.map(({ workbook }) => workbook)).toEqual(none.figures.map(() => null));
    expect(agreementInWords(none)).toContain("the workbook holds no saved figures");

    const noTax = (await read({ [BST_FILE]: await withoutSavedFigures(bytes, ["Income Tax"]) })).agreement;
    expect(noTax.state).toBe("agrees");
    expect(noTax.figures.at(-1)).toMatchObject({ workbook: null, sheet: "Income Tax", cell: "E18" });
  });

  it("a year with no rates is not compared, and the read goes on", async () => {
    const { workbookSet, book, lines } = await read(exampleFiles("bst"));
    const later = { ...book, documentInfo: { ...book.documentInfo, periodCoveredStart: "2090-04-06", periodCoveredEnd: "2091-04-05" } };
    const agreement = await workbookAgreement(workbookSet, "bst", later, lines);
    expect(agreement.state).toBe("not-compared");
    expect(agreement.figures.every(({ workbook, ours }) => typeof workbook === "number" && ours === null)).toBe(true);
    expect(agreementInWords(agreement)).toContain("DIYA-GL could not load tax rates for its year");
  });

  it("a workbook with a line that cannot be worked out opens, and the comparison names the line", { timeout: 60000 }, async () => {
    const files = exampleFiles("se");
    const vatAboveAmount = await applyCellWrites(files["Sales.xlsx"], { Apr: { H5: 25000 } });
    const { agreement, lines } = await read({ ...files, "Sales.xlsx": vatAboveAmount });
    expect(lines.length).toBeGreaterThan(0);
    expect(agreement.state).toBe("not-compared");
    expect(agreementInWords(agreement)).toMatch(
      /because DIYA-GL cannot work out its entries: Line \S+ states VAT of 25000 on an amount of/,
    );
  });

  it("a book that came from no workbook carries no agreement", async () => {
    const { book, lines } = await read(exampleFiles("bst"));
    expect(await readBookSource(Buffer.from(writeBookJson(book, lines)), "book.json", { products: PRODUCTS })).not.toHaveProperty(
      "agreement",
    );
  });
});

describe("what the commands and the assistant tool say of it", () => {
  let dir;
  const at = (...path) => join(dir, ...path);

  function run(command, ...args) {
    return new Promise((done, fail) => {
      const child = spawn(process.execPath, [resolve(ROOT, "app", "bin", `${command}.js`), ...args], { cwd: ROOT });
      const said = { stdout: "", stderr: "" };
      for (const stream of ["stdout", "stderr"]) child[stream].on("data", (chunk) => (said[stream] += chunk));
      child.on("error", fail);
      child.on("close", (status) => done({ status, ...said }));
    });
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbook-agreement-"));
    mkdirSync(at("typed"));
    writeFileSync(at("agrees.xlsx"), exampleFiles("bst")[BST_FILE]);
    writeFileSync(at("typed", BST_FILE), (await withCostTypedOver("bst"))[BST_FILE]);
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const EXPENSES =
    /^ {2}Expenses: workbook £127,254\.00, worked out £125,989\.00 \(differs\), GB_Accounts_Basic_Sole_Trader\.xlsx Profit & Loss Acc!C22$/m;
  const AGREES = /^The accounts in the workbook agree with the figures that DIYA-GL works out from its entries\.$/m;

  it("read-workbook writes the book, names each figure and exits 4 when one differs", { timeout: 60000 }, async () => {
    const [file, directory, agrees, help] = await Promise.all([
      run("export", "--file", at("typed", BST_FILE), "--output-dir", at("from-file")),
      run("export", "--package", "bst", "--source-dir", at("typed"), "--output-dir", at("from-dir")),
      run("export", "--file", at("agrees.xlsx"), "--output-dir", at("from-agrees")),
      run("export", "--help"),
    ]);
    for (const ran of [file, directory]) {
      expect(ran.stderr).toMatch(EXPENSES);
      expect(ran.stdout).not.toContain("worked out £");
      expect(ran.status).toBe(4);
    }
    expect(existsSync(at("from-file", "bookchecks.json"))).toBe(true);
    expect(existsSync(at("from-dir", "book.toml"))).toBe(true);
    expect(agrees.stderr).toMatch(AGREES);
    expect(agrees.status).toBe(0);
    expect(help.stdout).toMatch(/^Exit 4: the files are written, and a figure in the workbook's accounts differs/m);
  });

  it("read-workbook on a workbook that nothing worked out prints one line and exits 0", { timeout: 60000 }, async () => {
    writeFileSync(at("alone.xlsx"), (await withSaleWrittenAlone("bst"))[BST_FILE]);
    const { status, stderr } = await run("export", "--file", at("alone.xlsx"), "--output-dir", at("from-alone"));
    expect(stderr.trim()).toBe(
      "The accounts in the workbook were not compared, because the workbook was not worked out since the last change. " +
        "Open it in your spreadsheet program and save it, then read it again.",
    );
    expect(status).toBe(0);
    const { agreement } = await TOOLS.extract_book.handler(createSession(), { path: at("alone.xlsx") });
    expect([agreement.state, agreement.summary]).toEqual(["not-worked-out", stderr.trim()]);
  });

  it("read-workbook and extract_book say that a figure shows an error, and the command exits 4", { timeout: 60000 }, async () => {
    writeFileSync(at("error.xlsx"), (await withErrorIn("bst", "Profit & Loss Acc", "C24"))[BST_FILE]);
    const { status, stderr } = await run("export", "--file", at("error.xlsx"), "--output-dir", at("from-error"));
    expect(stderr).toMatch(/^The workbook shows an error in Profit & Loss Acc!C24 \(#DIV\/0!\)\. /m);
    expect(stderr).toMatch(/^ {2}Profit before tax: workbook #DIV\/0!, worked out £264,651\.00 \(error\), /m);
    expect(status).toBe(4);
    const { agreement } = await TOOLS.extract_book.handler(createSession(), { path: at("error.xlsx") });
    expect(stderr).toContain(agreement.summary);
  });

  it("link, roll-forward and write-workbook name each figure and do their work", { timeout: 60000 }, async () => {
    const typed = at("typed", BST_FILE);
    const [link, roll, write] = await Promise.all([
      run("link", typed),
      run("roll-forward", "--data", typed, "--output-dir", at("rolled")),
      run("write-workbook", "--file", typed, "--output-dir", at("written")),
    ]);
    for (const ran of [link, roll, write]) {
      expect(ran.stderr).toMatch(EXPENSES);
      expect(ran.status).toBe(0);
    }
    expect(link.stdout).toMatch(/^https:\/\/diya-gl\.co\.uk\/bst\.html#\S+\n$/);
  });

  it("extract_book returns the figures of a workbook, and none for a book", { timeout: 60000 }, async () => {
    const { agreement } = await TOOLS.extract_book.handler(createSession(), { path: at("typed", BST_FILE) });
    expect(agreement.state).toBe("differs");
    expect(agreement.summary).toBe(agreementInWords(agreement));
    expect(agreement.figures.find(({ name }) => name === "Expenses")).toEqual({
      name: "Expenses",
      workbook: 127254,
      ours: 125989,
      file: BST_FILE,
      sheet: "Profit & Loss Acc",
      cell: "C22",
    });

    const { book, lines } = await read(exampleFiles("bst"));
    writeFileSync(at("book.json"), writeBookJson(book, lines));
    expect(await TOOLS.extract_book.handler(createSession(), { path: at("book.json") })).not.toHaveProperty("agreement");
  });
});
