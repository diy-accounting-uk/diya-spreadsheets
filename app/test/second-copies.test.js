// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// second-copies.test.js — a zip with a workbook of the package twice stops the
// read with what each copy is, and is read with the copy that a person names.
// A workbook that is no file of the package is named as not read.

import { describe, it, expect, beforeAll } from "vitest";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import JSZip from "jszip";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { createSession, TOOLS } from "../lib/mcp/diya-gl-tools.js";
import { PRODUCTS } from "../lib/products.js";
import { CopyNotUsableError, notReadInWords, SecondCopyError } from "../lib/second-copies.js";
import { applyCellWrites, toExcelSerial } from "../lib/spreadsheet-runner.js";
import { exampleFiles } from "./helpers/typed-over-accounts.js";
import { linkedToCopy, savedOn, zipOfWorkbooks } from "./helpers/second-copies.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 120000;
const RECOVERED = "Purchases(AutoRecovered).xlsx";

const readZip = async (files, options) => readBookSource(await zipOfWorkbooks(files), "package.zip", { products: PRODUCTS, ...options });
const refusalOf = (files, options) =>
  readZip(files, options).then(
    () => undefined,
    (error) => error,
  );
const purchasesOf = ({ lines }) => lines.filter((line) => line.sourceJournalID === "purchases");

describe("a zip with a workbook of the package twice", () => {
  let files;
  let own;
  beforeAll(async () => {
    const package_ = exampleFiles("se");
    own = purchasesOf(await readZip(package_)).length;
    const more = await applyCellWrites(package_["Purchases.xlsx"], {
      Jun: { A250: toExcelSerial(2026, 6, 9), B250: "Hill Farm Dairy", F250: "s", G250: 48 },
    });
    files = {
      ...package_,
      "Purchases.xlsx": await savedOn(package_["Purchases.xlsx"], "2026-05-03"),
      [RECOVERED]: await savedOn(more, "2026-06-11"),
      "Financialaccounts.xlsx": await linkedToCopy(package_["Financialaccounts.xlsx"], "Purchases.xlsx", RECOVERED),
    };
  }, TIMEOUT);

  it(
    "stops with each name, its day, its entries and the one that the accounts were worked out with",
    async () => {
      const refusal = await refusalOf(files);
      expect(refusal).toBeInstanceOf(SecondCopyError);
      expect(refusal.message).toBe("This zip has two copies of Purchases.xlsx. Which one is right?");
      expect(refusal.copies).toEqual([
        { name: "Purchases.xlsx", saved: "2026-05-03", entries: own, isLinked: false },
        { name: RECOVERED, saved: "2026-06-11", entries: own + 1, isLinked: true },
      ]);
      expect(refusal.details).toEqual([
        `"Purchases.xlsx", last saved 3 May 2026, ${own} entries`,
        `"${RECOVERED}", last saved 11 June 2026, ${own + 1} entries, the accounts workbook was worked out with this one`,
      ]);
    },
    TIMEOUT,
  );

  it(
    "is read with the copy that the person names, whichever it is",
    async () => {
      expect(purchasesOf(await readZip(files, { use: [RECOVERED] }))).toHaveLength(own + 1);
      expect(purchasesOf(await readZip(files, { use: ["purchases.xlsx"] }))).toHaveLength(own);
    },
    TIMEOUT,
  );

  it(
    "refuses a name that is no copy",
    async () => {
      expect(await refusalOf(files, { use: [RECOVERED, "Sales.xlsx"] })).toBeInstanceOf(CopyNotUsableError);
      expect(await refusalOf(exampleFiles("se"), { use: [RECOVERED] })).toBeInstanceOf(CopyNotUsableError);
      expect(await refusalOf(exampleFiles("bst"), { use: [RECOVERED] })).toBeInstanceOf(CopyNotUsableError);
    },
    TIMEOUT,
  );

  it(
    "asks about each such workbook, one after the other",
    async () => {
      const both = { ...files, "Copy of Sales.xlsx": files["Sales.xlsx"] };
      const first = await refusalOf(both, { use: [RECOVERED] });
      expect(first.message).toContain("two copies of Sales.xlsx");
      expect((await readZip(both, { use: [RECOVERED, "Copy of Sales.xlsx"] })).product).toBe("se");
    },
    TIMEOUT,
  );

  it.each([
    "Purchases (1).xlsx",
    "Purchases - Copy.xlsx",
    "Purchases_backup.xlsx",
    "PURCHASES 2.xlsx",
    "What we bought.xlsx",
    "last month/Purchases.xlsx",
  ])(
    "knows %s for a copy",
    async (name) => {
      const package_ = exampleFiles("ltd");
      const refusal = await refusalOf({ ...package_, [name]: package_["Purchases.xlsx"] });
      expect(refusal.message).toContain("two copies of Purchases.xlsx");
      expect(refusal.copies.map((copy) => copy.name)).toContain(name);
      expect(refusal.copies.every(({ isLinked }) => !isLinked)).toBe(name.includes("/"));
    },
    TIMEOUT,
  );

  it(
    "holds for a package of one workbook too",
    async () => {
      const [[name, bytes]] = Object.entries(exampleFiles("bst"));
      const two = { [name]: bytes, "My accounts.xlsx": bytes };
      const refusal = await refusalOf(two);
      expect(refusal.message).toBe("This zip has two of our workbooks. Which one is right?");
      expect(refusal.copies.every(({ entries }) => entries > 100)).toBe(true);
      const read = await readZip(two, { use: ["My accounts.xlsx"] });
      expect([read.product, read.notRead]).toEqual(["bst", [name]]);
    },
    TIMEOUT,
  );
});

describe("a workbook that is no file of the package", () => {
  const budget = async () => {
    const zip = new JSZip();
    zip.file("xl/workbook.xml", '<workbook><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>');
    zip.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
    zip.file("xl/worksheets/sheet1.xml", "<worksheet><sheetData/></worksheet>");
    return zip.generateAsync({ type: "uint8array" });
  };

  it(
    "is named as not read, and so is a second bank workbook and a file with a password",
    async () => {
      const package_ = exampleFiles("ltd");
      const { notRead } = await readZip({
        ...package_,
        "Budget.xlsx": await budget(),
        "Santander.xlsx": package_["Savingaccount.xlsx"],
        "Locked.xlsx": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]),
      });
      expect(notRead).toEqual(["Budget.xlsx", "Santander.xlsx", "Locked.xlsx"]);
      expect(notReadInWords(notRead)).toBe(
        'Not read: "Budget.xlsx", "Santander.xlsx" and "Locked.xlsx", because they are no files of the package.',
      );
    },
    TIMEOUT,
  );

  it(
    "is none of the two that a Company package has beside its accounts, and no file that Excel keeps while one is open",
    async () => {
      const package_ = exampleFiles("ltd");
      const { notRead } = await readZip({ ...package_, "CT600OnlineLookALike.xlsx": await budget(), "~$Sales.xlsx": new Uint8Array(165) });
      expect(Object.keys(package_)).toContain("expensesform.xlsx");
      expect(notRead).toEqual([]);
      expect(notReadInWords(notRead)).toBe("");
    },
    TIMEOUT,
  );
});

describe("the command and the assistant", () => {
  let dir;
  let zipPath;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "copies-"));
    zipPath = join(dir, "package.zip");
    const package_ = exampleFiles("se");
    writeFileSync(zipPath, await zipOfWorkbooks({ ...package_, [RECOVERED]: package_["Purchases.xlsx"] }));
    return () => rmSync(dir, { recursive: true });
  }, TIMEOUT);

  const run = (...args) =>
    promisify(execFile)(process.execPath, [resolve(ROOT, "app", "bin", "export.js"), "--file", zipPath, "--output-dir", dir, ...args]).then(
      ({ stderr }) => ({ code: 0, stderr }),
      ({ code, stderr }) => ({ code, stderr }),
    );

  it(
    "refuse with the same facts, and read the copy that is named",
    async () => {
      const refused = await run();
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("This zip has two copies of Purchases.xlsx. Which one is right?");
      expect(refused.stderr).toContain(`Run the command again with --use "Purchases.xlsx" or --use "${RECOVERED}".`);
      expect((await run("--use", RECOVERED)).code).toBe(0);

      const session = createSession();
      await expect(TOOLS.extract_book.handler(session, { path: zipPath })).rejects.toThrow(
        /two copies of Purchases\.xlsx\. Which one is right\?\n- "Purchases\.xlsx", last saved .*\n- "Purchases\(AutoRecovered\)\.xlsx", last saved /,
      );
      const read = await TOOLS.extract_book.handler(session, { path: zipPath, use: [RECOVERED] });
      expect(read.lines.length).toBeGreaterThan(100);
    },
    TIMEOUT,
  );
});
