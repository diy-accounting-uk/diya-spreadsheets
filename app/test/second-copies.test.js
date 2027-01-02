// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// second-copies.test.js — a zip with a workbook of the package twice stops the
// read with what each copy is, and is read with the copy that a person names.
// A workbook that is no file of the package is named as not read.

import { describe, it, expect, beforeAll } from "vitest";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import JSZip from "jszip";
import { readBookSource } from "../lib/diya-gl-interchange.js";
import { createSession, TOOLS } from "../lib/mcp/diya-gl-tools.js";
import { agreementInWords } from "../lib/workbook-agreement.js";
import { PRODUCTS } from "../lib/products.js";
import { CopyNotUsableError, notReadInWords, RenamedFilesError, SecondCopyError, UnreadableWorkbookError } from "../lib/second-copies.js";
import { applyCellWrites, toExcelSerial } from "../lib/spreadsheet-runner.js";
import { exampleFiles } from "./helpers/typed-over-accounts.js";
import { asAnyYearPackage, entriesOfYear, todaysPackage } from "./helpers/any-year-package.js";
import { linkedToCopy, readFromBoth, savedOn, zipOfWorkbooks } from "./helpers/second-copies.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 120000;
const RECOVERED = "Purchases(AutoRecovered).xlsx";

const readZip = async (files, options) => readBookSource(await zipOfWorkbooks(files), "package.zip", { products: PRODUCTS, ...options });
const refusalOf = (files, options) =>
  readZip(files, options).then(
    () => undefined,
    (error) => error,
  );
// The same workbook, saved on another day.
const otherBytes = (bytes) => savedOn(bytes, "2026-06-11");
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
        { name: "Purchases.xlsx", saved: "2026-05-03", entries: { count: own, total: 135478.75 }, problem: null, readBy: null },
        { name: RECOVERED, saved: "2026-06-11", entries: { count: own + 1, total: 135526.75 }, problem: null, readBy: "every figure" },
      ]);
      expect(refusal.details).toEqual([
        `"Purchases.xlsx", last saved 3 May 2026, ${own} entries that come to £135,478.75`,
        `"${RECOVERED}", last saved 11 June 2026, ${own + 1} entries that come to £135,526.75, the accounts read every figure from it`,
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
      const both = { ...files, "Copy of Sales.xlsx": await otherBytes(files["Sales.xlsx"]) };
      const first = await refusalOf(both, { use: [RECOVERED] });
      expect(first.message).toContain("two copies of Sales.xlsx");
      expect(first.answered).toEqual([RECOVERED]);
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
      const refusal = await refusalOf({ ...package_, [name]: await otherBytes(package_["Purchases.xlsx"]) });
      expect(refusal.message).toContain("two copies of Purchases.xlsx");
      expect(refusal.copies.map((copy) => copy.name)).toContain(name);
      expect(refusal.copies.filter(({ readBy }) => readBy)).toEqual([
        expect.objectContaining({ name: "Purchases.xlsx", readBy: "every figure" }),
      ]);
    },
    TIMEOUT,
  );

  it(
    "holds for a package of one workbook too",
    async () => {
      const [[name, bytes]] = Object.entries(exampleFiles("bst"));
      const two = { [name]: bytes, "My accounts.xlsx": await otherBytes(bytes) };
      const refusal = await refusalOf(two);
      expect(refusal.message).toBe("This zip has two of our workbooks. Which one is right?");
      expect(refusal.copies.every(({ entries }) => entries.count > 100 && entries.total > 100000)).toBe(true);
      const read = await readZip(two, { use: ["My accounts.xlsx"] });
      expect([read.product, read.notRead]).toEqual(["bst", [name]]);
    },
    TIMEOUT,
  );
});

const HUB = "Financialaccounts.xlsx";
const MACHINE = "-LAPTOP-7K2.xlsx";
const renamed = (files, name) => Object.fromEntries(Object.entries(files).map(([file, bytes]) => [name(file), bytes]));

describe("a copy whose name says little", () => {
  it.each([
    ["ltd", "Currentaccount.xlsx", `Currentaccount${MACHINE}`],
    ["ltd", "Savingaccount.xlsx", "Santander.xlsx"],
    ["ltd", "Creditcardaccount.xlsx", "Card.xlsx"],
    ["ltd", "Cashaccount.xlsx", "Till.xlsx"],
    ["se", "Bank.xlsx", "Barclays.xlsx"],
    ["se", "Cash.xlsx", "Petty.xlsx"],
  ])(
    "is known in a %s package by its tabs and headings, %s as %s",
    async (product, file, name) => {
      const package_ = exampleFiles(product);
      const refusal = await refusalOf({ ...package_, [name]: await otherBytes(package_[file]) });
      expect(refusal.message).toBe(`This zip has two copies of ${file}. Which one is right?`);
      expect(refusal.copies.map((copy) => copy.name)).toEqual([file, name]);
    },
    TIMEOUT,
  );

  it(
    "is told from the other bank workbooks by its own headings, in a package that words them in another way",
    async () => {
      const package_ = exampleFiles("ltd");
      const banks = {
        "Currentaccount.xlsx": "Money at the bank",
        "Savingaccount.xlsx": "Money put by",
        "Cashaccount.xlsx": "Money in the till",
      };
      const worded = { ...package_ };
      for (const [file, words] of Object.entries(banks)) {
        worded[file] = await applyCellWrites(package_[file], { Mar: { F2: words, D2: `${words}, paid in` } });
      }
      for (const file of Object.keys(banks)) {
        const refusal = await refusalOf({ ...worded, "Another.xlsx": await otherBytes(worded[file]) });
        expect(refusal.message).toBe(`This zip has two copies of ${file}. Which one is right?`);
      }
    },
    TIMEOUT,
  );

  it(
    "is no copy of a bank workbook for having a tab a month and others beside them",
    async () => {
      const package_ = exampleFiles("ltd");
      const zip = await JSZip.loadAsync(package_["Payslips.xlsx"]);
      const workbook = await zip.file("xl/workbook.xml").async("string");
      zip.file("xl/workbook.xml", workbook.replace('name="Employee"', 'name="Staff"'));
      const read = await readZip({ ...package_, "Rota.xlsx": await zip.generateAsync({ type: "uint8array" }) });
      expect(read.notRead).toEqual(["Rota.xlsx"]);
      const more = await JSZip.loadAsync(package_["Savingaccount.xlsx"]);
      const tabs = await more.file("xl/workbook.xml").async("string");
      const first = /<sheet [^>]*name="Mar"[^>]*\/>/.exec(tabs)[0];
      more.file("xl/workbook.xml", tabs.replace(first, `${first}${first.replace('name="Mar"', 'name="Notes"')}`));
      const refusal = await refusalOf({ ...package_, "Santander.xlsx": await more.generateAsync({ type: "uint8array" }) });
      expect(refusal.message).toContain("two copies of Savingaccount.xlsx");
    },
    TIMEOUT,
  );

  it(
    "is asked about where the accounts read it, and is read when it is picked",
    async () => {
      const package_ = exampleFiles("ltd");
      const name = `Currentaccount${MACHINE}`;
      const files = {
        ...package_,
        [name]: await applyCellWrites(package_["Currentaccount.xlsx"], { Apr: { F7: 9200 } }),
        [HUB]: await linkedToCopy(package_[HUB], "Currentaccount.xlsx", name),
      };
      const refusal = await refusalOf(files);
      expect(refusal.copies.map(({ readBy }) => readBy)).toEqual([null, "every figure"]);
      const has = ({ lines }, amount) => lines.some((line) => line.sourceJournalID === "bank" && line.amount === amount);
      expect(has(await readZip(files, { use: [name] }), 9200)).toBe(true);
      const other = await readZip(files, { use: ["Currentaccount.xlsx"] });
      expect(has(other, 9200)).toBe(false);
      expect(agreementInWords(other.agreement)).toContain("because they were worked out with another copy of Currentaccount.xlsx.");
    },
    TIMEOUT,
  );

  it(
    "is a question of its own where it is no file of the package and the accounts read it",
    async () => {
      const package_ = exampleFiles("se");
      const zip = await JSZip.loadAsync(package_["Cash.xlsx"]);
      zip.file("xl/workbook.xml", (await zip.file("xl/workbook.xml").async("string")).replace('name="Apr"', 'name="Takings"'));
      const files = {
        ...package_,
        "Shop.xlsx": await zip.generateAsync({ type: "uint8array" }),
        [HUB]: await readFromBoth(package_[HUB], "Cash.xlsx", "Shop.xlsx", ["Apr"]),
      };
      const refusal = await refusalOf(files);
      expect(refusal.message).toContain('The accounts read figures from "Shop.xlsx", which is no file of the package.');
      expect(refusal.copies.map(({ name }) => name)).toEqual(["without Shop.xlsx"]);
      expect((await readZip(files, { use: ["without Shop.xlsx"] })).product).toBe("se");
    },
    TIMEOUT,
  );
});

describe("accounts that read some months from each copy", () => {
  it(
    "say which months, mark neither as the right one, and are not compared after the choice",
    async () => {
      const package_ = exampleFiles("ltd");
      const files = {
        ...package_,
        [RECOVERED]: await applyCellWrites(package_["Purchases.xlsx"], { Feb: { F5: 9000 } }),
        [HUB]: await readFromBoth(package_[HUB], "Purchases.xlsx", RECOVERED, ["Jan", "Feb"]),
      };
      const refusal = await refusalOf(files);
      expect(refusal.message).toBe(
        "This zip has two copies of Purchases.xlsx, and the accounts read some months from each. " +
          "Put the entries of both in one file, or choose the one to read.",
      );
      expect(refusal.copies.map(({ readBy }) => readBy)).toEqual(["Mar to Dec", "Jan and Feb"]);
      for (const use of ["Purchases.xlsx", RECOVERED]) {
        const { agreement } = await readZip(files, { use: [use] });
        expect(agreement.state).toBe("not-compared");
        expect(agreementInWords(agreement)).toContain(
          "because they read part of Purchases.xlsx from another copy of it. Put the entries of both copies in Purchases.xlsx,",
        );
      }
    },
    TIMEOUT,
  );
});

describe("what two copies are told apart by", () => {
  const package_ = exampleFiles("se");

  it(
    "is no question where the bytes are the same",
    async () => {
      const bytes = package_["Purchases.xlsx"];
      const read = await readZip({ ...package_, "Purchases (1).xlsx": bytes, "old/Purchases.xlsx": bytes });
      expect([read.notRead, read.agreement.state]).toEqual([[], "agrees"]);
      const spare = { ...package_, "Purchases (1).xlsx": bytes, "Purchases (2).xlsx": await otherBytes(bytes) };
      expect((await refusalOf(spare)).copies.map(({ name }) => name)).toEqual(["Purchases.xlsx", "Purchases (2).xlsx"]);
      expect((await readZip(spare, { use: ["Purchases (1).xlsx"] })).product).toBe("se");
    },
    TIMEOUT,
  );

  it(
    "has the total where the days and the counts are the same",
    async () => {
      const other = await applyCellWrites(package_["Purchases.xlsx"], { Apr: { G5: 77777 } });
      const { copies } = await refusalOf({ ...package_, "Purchases (1).xlsx": other });
      expect(copies.map(({ entries }) => entries.count)).toEqual([396, 396]);
      expect(copies.map(({ entries }) => entries.total)).toEqual([135478.75, 212055.75]);
    },
    TIMEOUT,
  );

  it(
    "has the folder of the accounts where they share a name",
    async () => {
      const files = { ...renamed(package_, (file) => `Books/${file}`), "old/Purchases.xlsx": await otherBytes(package_["Purchases.xlsx"]) };
      const { copies } = await refusalOf(files);
      expect(copies.map(({ name, readBy }) => [name, readBy])).toEqual([
        ["Books/Purchases.xlsx", "every figure"],
        ["old/Purchases.xlsx", null],
      ]);
      const pointed = { ...files, [`Books/${HUB}`]: await linkedToCopy(package_[HUB], "Purchases.xlsx", "x/old/Purchases.xlsx") };
      expect((await refusalOf(pointed)).copies.map(({ readBy }) => readBy)).toEqual([null, "every figure"]);
    },
    TIMEOUT,
  );

  it(
    "ends the question where two paths differ in capitals alone",
    async () => {
      const files = {
        ...renamed(package_, (file) => `Books/${file}`),
        "books/purchases.xlsx": await otherBytes(package_["Purchases.xlsx"]),
      };
      expect(await refusalOf(files)).toBeInstanceOf(SecondCopyError);
      for (const use of ["Books/Purchases.xlsx", "books/purchases.xlsx"]) expect((await readZip(files, { use: [use] })).product).toBe("se");
    },
    TIMEOUT,
  );

  it(
    "leaves out the files that no book is read from",
    async () => {
      const company = exampleFiles("ltd");
      const invoice = await otherBytes(company["Salesinvoice.xlsx"]);
      const read = await readZip({
        ...company,
        "Sales invoice 101.xlsx": invoice,
        "Copy of Vatreturns.xlsx": await otherBytes(company["Vatreturns.xlsx"]),
        "expensesform (2).xlsx": await otherBytes(company["expensesform.xlsx"]),
      });
      expect([read.product, read.notRead]).toEqual(["ltd", []]);
    },
    TIMEOUT,
  );
});

describe("a copy that does not go with the package", () => {
  it(
    "is said to be in another layout, and is refused when it is picked",
    async () => {
      const now = await todaysPackage("2026-10-31", entriesOfYear("2026-10-31"));
      const older = await asAnyYearPackage(now, "2026-10-31");
      for (const [files, other] of [
        [now, older],
        [older, now],
      ]) {
        const both = { ...files, "Purchases old.xlsx": other["Purchases.xlsx"] };
        const { copies, details } = await refusalOf(both);
        expect(copies.map(({ entries }) => entries)).toEqual([{ count: 3, total: 204 }, null]);
        expect(details[1]).toMatch(/is in another layout, which cannot be read with this package$/);
        expect((await refusalOf(both, { use: ["Purchases old.xlsx"] })).message).toBe(
          '"Purchases old.xlsx" is in another layout, which cannot be read with this package. Open the zip again and choose another copy.',
        );
      }
    },
    TIMEOUT,
  );

  it(
    "does not change the layout of today's package by a date in its name",
    async () => {
      const package_ = exampleFiles("se");
      const refusal = await refusalOf({ ...package_, "Sales050424.xlsx": await otherBytes(package_["Sales.xlsx"]) });
      expect(refusal.message).toBe("This zip has two copies of Sales.xlsx. Which one is right?");
      const dated = renamed(package_, (file) => file.replace(".xlsx", "050424.xlsx"));
      expect((await refusalOf({ ...dated, "Sales.xlsx": package_["Sales.xlsx"] })).name).toBe("OlderPackageError");
    },
    TIMEOUT,
  );

  it.each([
    ["is no workbook", Buffer.from("not a workbook")],
    ["has a password", Buffer.concat([Buffer.from("D0CF11E0A1B11AE1", "hex"), Buffer.alloc(504)])],
  ])(
    "is named where it %s",
    async (_what, spoilt) => {
      const package_ = exampleFiles("se");
      const withCopy = { ...package_, "Purchases (1).xlsx": spoilt };
      const refusal = await refusalOf(withCopy);
      expect(refusal.details[1]).toBe('"Purchases (1).xlsx", does not open, because it has a password or is damaged');
      expect((await readZip(withCopy, { use: ["Purchases.xlsx"] })).product).toBe("se");
      expect(await refusalOf(withCopy, { use: ["Purchases (1).xlsx"] })).toBeInstanceOf(CopyNotUsableError);
      for (const file of ["Purchases.xlsx", HUB]) {
        const own = await refusalOf({ ...package_, [file]: spoilt });
        expect(own).toBeInstanceOf(UnreadableWorkbookError);
        expect(own.message).toContain(`"${file}" does not open.`);
      }
    },
    TIMEOUT,
  );
});

describe("a package with a copy in place of a file", () => {
  const messageOf = (file, name) =>
    `${file} is not in this zip, and "${name}" is. Give it the name ${file}, put all the workbooks in one zip, and open it again.`;

  it.each([
    ["ltd", "Currentaccount.xlsx", "Copy of Currentaccount.xlsx"],
    ["ltd", "Payslips.xlsx", "Payslips (1).xlsx"],
    ["se", HUB, "Financialaccounts (2).xlsx"],
  ])(
    "names both the file that is there and the name it must have, %s %s",
    async (product, file, name) => {
      const refusal = await refusalOf(renamed(exampleFiles(product), (own) => (own === file ? name : own)));
      expect(refusal).toBeInstanceOf(RenamedFilesError);
      expect(refusal.message).toBe(messageOf(file, name));
    },
    TIMEOUT,
  );

  it(
    "lists each file where every one has another name, in ten lines at the most",
    async () => {
      const refusal = await refusalOf(renamed(exampleFiles("ltd"), (file) => file.replace(".xlsx", " (1).xlsx")));
      expect(refusal.message).toBe(`${messageOf(HUB, "Financialaccounts (1).xlsx")} 9 more files have another name too.`);
      expect(refusal.details).toHaveLength(10);
      expect(refusal.details[1]).toBe('"Sales (1).xlsx" must have the name Sales.xlsx');
    },
    TIMEOUT,
  );
});

describe("a zip with two whole packages, each in a folder", () => {
  it(
    "asks once, and reads the files of the folder that is picked and no other",
    async () => {
      const package_ = exampleFiles("se");
      const later = { ...package_, "Purchases.xlsx": await applyCellWrites(package_["Purchases.xlsx"], { Apr: { G5: 77777 } }) };
      const files = {
        ...renamed(package_, (file) => `2025/${file}`),
        ...renamed(later, (file) => `2026/${file}`),
        "2026/Notes.xlsx": later["Vat.xlsx"],
      };
      const refusal = await refusalOf(files);
      expect(refusal.message).toBe("This zip has two packages, each in a folder. Which one is right?");
      expect(refusal.copies.map(({ name, entries }) => [name, entries.count])).toEqual([
        ["2025/", 702],
        ["2026/", 702],
      ]);
      const totalOf = async (use) => purchasesOf(await readZip(files, { use })).reduce((sum, { amount }) => sum + amount, 0);
      expect(await totalOf(["2025/"])).toBeCloseTo(135478.75, 2);
      expect(await totalOf(["2026/"])).toBeCloseTo(212055.75, 2);
      expect(await refusalOf(files, { use: ["2025/", "2026/Purchases.xlsx"] })).toBeInstanceOf(CopyNotUsableError);
    },
    TIMEOUT,
  );

  it(
    "goes on to a second copy in the folder that is picked, and keeps the first answer",
    async () => {
      const package_ = exampleFiles("se");
      const copy = await otherBytes(package_["Sales.xlsx"]);
      const files = { ...package_, ...renamed(package_, (file) => `Backup/${file}`), "Backup/Sales (1).xlsx": copy };
      expect((await refusalOf(files)).copies.map(({ name }) => name)).toEqual(["./", "Backup/"]);
      expect((await readZip(files, { use: ["./"] })).product).toBe("se");
      const second = await refusalOf(files, { use: ["Backup/"] });
      expect(second.answered).toEqual(["Backup/"]);
      expect((await readZip(files, { use: ["Backup/", "Sales (1).xlsx"] })).product).toBe("se");
    },
    TIMEOUT,
  );

  it(
    "is no question where the two are the same",
    async () => {
      const package_ = exampleFiles("se");
      const files = { ...renamed(package_, (file) => `one/${file}`), ...renamed(package_, (file) => `two/${file}`) };
      expect((await readZip(files)).notRead).toEqual([]);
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
    "is named as not read, and so is a file with a password",
    async () => {
      const package_ = exampleFiles("ltd");
      const { notRead } = await readZip({
        ...package_,
        "Budget.xlsx": await budget(),
        "Locked.xlsx": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]),
      });
      expect(notRead).toEqual(["Budget.xlsx", "Locked.xlsx"]);
      expect(notReadInWords(notRead)).toBe('Not read: "Budget.xlsx" and "Locked.xlsx", because they are no files of the package.');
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
    writeFileSync(zipPath, await zipOfWorkbooks({ ...package_, [RECOVERED]: await otherBytes(package_["Purchases.xlsx"]) }));
    return () => rmSync(dir, { recursive: true });
  }, TIMEOUT);

  const commandOn = (args) =>
    promisify(execFile)(process.execPath, [resolve(ROOT, "app", "bin", "export.js"), ...args]).then(
      ({ stderr }) => ({ code: 0, stderr }),
      ({ code, stderr }) => ({ code, stderr }),
    );
  const run = (...args) => commandOn(["--file", zipPath, "--output-dir", dir, ...args]);

  it(
    "refuse with the same facts, and read the copy that is named",
    async () => {
      const refused = await run();
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("This zip has two copies of Purchases.xlsx. Which one is right?");
      expect(refused.stderr).toContain(`Run the command again with one of these:\n  --use "Purchases.xlsx"\n  --use "${RECOVERED}"`);
      expect((await run("--use", RECOVERED)).code).toBe(0);

      const session = createSession();
      await expect(TOOLS.extract_book.handler(session, { path: zipPath })).rejects.toThrow(
        /two copies of Purchases\.xlsx\. Which one is right\?\n- "Purchases\.xlsx", last saved .*\n- "Purchases\(AutoRecovered\)\.xlsx", last saved .*\n.*\nuse: \["Purchases\.xlsx"\]\nuse: \["Purchases\(AutoRecovered\)\.xlsx"\]$/,
      );
      const read = await TOOLS.extract_book.handler(session, { path: zipPath, use: [RECOVERED] });
      expect(read.lines.length).toBeGreaterThan(100);
    },
    TIMEOUT,
  );

  it(
    "ask the same of a folder, and name there what is no file of the package",
    async () => {
      const folder = join(dir, "package");
      mkdirSync(folder);
      const package_ = exampleFiles("se");
      const copy = await applyCellWrites(package_["Purchases.xlsx"], { Apr: { G5: 77777 } });
      for (const [name, bytes] of Object.entries({ ...package_, [RECOVERED]: copy, "Budget.xlsx": new Uint8Array([1, 2]) })) {
        writeFileSync(join(folder, name), bytes);
      }
      const read = (...args) => commandOn(["--package", "se", "--source-dir", folder, "--output-dir", join(dir, "out"), ...args]);
      const refused = await read();
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("This zip has two copies of Purchases.xlsx. Which one is right?");
      const answered = await read("--use", "Purchases.xlsx");
      expect(answered.code).toBe(0);
      expect(answered.stderr).toContain('Not read: "Budget.xlsx", because it is no file of the package.');
    },
    TIMEOUT,
  );

  it(
    "keep the answers before in what to run next",
    async () => {
      const package_ = exampleFiles("se");
      const two = join(dir, "two.zip");
      const copies = {
        [RECOVERED]: await otherBytes(package_["Purchases.xlsx"]),
        "Copy of Sales.xlsx": await otherBytes(package_["Sales.xlsx"]),
      };
      writeFileSync(two, await zipOfWorkbooks({ ...package_, ...copies }));
      const first = await commandOn(["--file", two, "--output-dir", dir]);
      const [, flag] = /\n {2}(--use "[^"]+")/.exec(first.stderr);
      const answer = JSON.parse(flag.slice("--use ".length));
      const second = await commandOn(["--file", two, "--output-dir", dir, "--use", answer]);
      expect(second.stderr).toMatch(new RegExp(`\\n {2}${flag} --use "[^"]+"\\n {2}${flag} --use "[^"]+"`));
      await expect(TOOLS.extract_book.handler(createSession(), { path: two, use: [answer] })).rejects.toThrow(
        new RegExp(`use: \\["${answer}","[^"]+"\\]`),
      );
    },
    TIMEOUT,
  );
});
