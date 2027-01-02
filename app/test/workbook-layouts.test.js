// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test/workbook-layouts.test.js — the list of our packages, the package for
// any year end, and what a person reads when a package does not open.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn } from "child_process";
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { resolve } from "path";
import JSZip from "jszip";
import {
  readBookSource,
  openWorkbookPackage,
  packageInFolder,
  ChangedPackageError,
  UnknownBookSourceError,
} from "../lib/diya-gl-interchange.js";
import {
  SUPPORTED_BOOK_FORMATS,
  SUPPORTED_WORKBOOK_LAYOUTS,
  OlderPackageError,
  YearEndQuestionError,
  YearEndNotUsableError,
  layoutOfFileNames,
  layoutWritten,
  openedPackageInWords,
  supportedVersionsInWords,
  yearEndOfNamedTabs,
} from "../lib/workbook-layouts.js";
import { SCHEMA_VERSIONS, schemaVersionOf } from "../lib/app-resources.js";
import { workbookSetFromZipBytes, workbookSetFromDirectory, workbookSetFromWorkbook } from "../lib/workbook-set.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { PRODUCTS } from "../lib/products.js";
import { companyWithYears, packageOfLayout } from "./helpers/every-layout.js";
import { asAnyYearPackage, entriesOfYear, serialOf, todaysPackage, zipOfPackage } from "./helpers/any-year-package.js";

const ROOT = process.cwd();
const read = async (files, options = {}) => readBookSource(await zipOfPackage(files), "package.zip", { products: PRODUCTS, ...options });
const refusalOf = async (reading) =>
  reading.then(
    () => null,
    (error) => error,
  );

async function withParts(bytes, pattern, edit) {
  const zip = await JSZip.loadAsync(bytes);
  for (const path of Object.keys(zip.files).filter((name) => pattern.test(name)))
    zip.file(path, edit(await zip.file(path).async("string"), path));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
const withTabs = (bytes, rename) =>
  withParts(bytes, /^xl\/workbook\.xml$/, (xml) =>
    xml.replace(/(<sheet\b[^>]*?\bname=)"([^"]*)"/g, (all, before, tab) => `${before}"${rename(tab)}"`),
  );

describe("the list of supported versions", () => {
  it("has each book format once with the schema that reads it, and writes the newest", () => {
    const formats = SUPPORTED_BOOK_FORMATS.map(({ format }) => format);
    expect(formats).toEqual([...new Set(formats)].sort());
    expect([...new Set(SUPPORTED_BOOK_FORMATS.map(({ schema }) => schema))]).toEqual(SCHEMA_VERSIONS);
    for (const { format, schema } of SUPPORTED_BOOK_FORMATS) {
      expect(schemaVersionOf({ documentInfo: { "diya-gl:formatVersion": format } }), format).toBe(schema);
    }
    expect(SUPPORTED_BOOK_FORMATS.filter(({ writes }) => writes).map(({ schema }) => schema)).toEqual([SCHEMA_VERSIONS.at(-1)]);
  });

  it("names each layout once and says of each whether it is read", () => {
    const ids = SUPPORTED_WORKBOOK_LAYOUTS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      SUPPORTED_WORKBOOK_LAYOUTS.filter(({ reads, knownBy }) => typeof reads !== "boolean" || !(knownBy.tabs || knownBy.file)),
    ).toEqual([]);
    const words = supportedVersionsInWords().join("\n");
    for (const id of ids) expect(words).toContain(`  ${id}: `);
  });

  it("writes the first layout of each product, which is the newest, and no other", () => {
    for (const product of Object.keys(PRODUCTS)) {
      const ofProduct = SUPPORTED_WORKBOOK_LAYOUTS.filter((layout) => layout.product === product);
      expect(ofProduct.filter(({ writes }) => writes).map(({ id }) => id)).toEqual([ofProduct[0].id]);
      expect(layoutWritten(product)).toBe(ofProduct[0]);
    }
    expect(() => layoutWritten("payslip")).toThrow('No layout in the list is the one written for the product "payslip"');
  });

  it("knows every package in packages/ as the newest layout of its product", async () => {
    const newest = {
      "Company": "company-2026-12",
      "Self Employed": "se-2026-09",
      "Basic Sole Trader": "bst-2024",
      "Taxi Driver": "taxi-2026-12",
    };
    const found = {};
    for (const name of readdirSync(resolve(ROOT, "packages"))) {
      const kind = Object.keys(newest).find((product) => name.startsWith(`GB Accounts ${product} `));
      if (!kind) continue;
      const { layout } = await openWorkbookPackage(await workbookSetFromDirectory(resolve(ROOT, "packages", name)));
      (found[kind] ??= new Set()).add(layout);
    }
    expect(Object.fromEntries(Object.entries(found).map(([kind, layouts]) => [kind, [...layouts]]))).toEqual(
      Object.fromEntries(Object.entries(newest).map(([kind, layout]) => [kind, [layout]])),
    );
  }, 300000);
});

describe("the Company package for any year end", () => {
  it.each(["2026-04-30", "2026-10-31", "2026-12-31"])(
    "gives the lines and the book of today's package for the year to %s",
    async (yearEnd) => {
      const files = await todaysPackage(yearEnd, entriesOfYear(yearEnd));
      const today = await read(files);
      const any = await read(await asAnyYearPackage(files, yearEnd));
      expect(any.layout).toBe("company-any");
      expect(today.layout).toBe("company-2026-12");
      expect(any.lines).toEqual(today.lines);
      expect(any.lines.length).toBeGreaterThanOrEqual(9);
      expect(any.book).toEqual(today.book);
      expect(any.book.documentInfo.periodCoveredEnd).toBe(yearEnd);
      expect(any.agreement.figures).toEqual(today.agreement.figures);
      expect(any.overtyped).toEqual(today.overtyped);
    },
    120000,
  );

  it("asks which year end is right where the sheet and the entries differ, and takes the answer", async () => {
    const files = await todaysPackage("2026-10-31", entriesOfYear("2026-10-31"));
    const any = await asAnyYearPackage(files, "2026-10-31", { typed: "2026-04-30" });
    const question = await refusalOf(read(any));
    expect(question).toBeInstanceOf(YearEndQuestionError);
    expect(question).toMatchObject({ stated: null, suggested: "2026-10-31" });
    expect(question.message).toContain("30 April 2026");
    expect(question.message).toContain("31 October 2026");

    const answered = await read(any, { yearEnd: "2026-10-31" });
    const today = await read(files);
    expect(answered.lines).toEqual(today.lines);
    expect(answered.book).toEqual(today.book);

    for (const [yearEnd, words] of [
      ["2026-04-30", "30 April 2026"],
      ["2027-10-31", "31 October 2027"],
      ["2025-10-31", "31 October 2025"],
    ]) {
      const refusal = await refusalOf(read(any, { yearEnd }));
      expect(refusal).toBeInstanceOf(YearEndNotUsableError);
      expect(refusal.message).toBe(
        `The entries are dated 3 November 2025 to 5 October 2026, so they do not fit a year to ${words}. ` +
          "Choose the year end again, or correct the dates in the workbook.",
      );
    }
  }, 120000);

  describe("with entries in each month of the year to 31 March 2026", () => {
    const MARCH = "2026-03-31";
    const everyMonth = () => {
      const entries = { "Sales.xlsx": {}, "Purchases.xlsx": {} };
      for (let place = 1; place <= 12; place++) {
        const month = new Date(Date.UTC(2025, 2 + place, 1)).toISOString().slice(0, 8);
        const lastDay = new Date(Date.UTC(2025, 3 + place, 0)).toISOString().slice(0, 10);
        entries["Sales.xlsx"][place] = { A5: serialOf(`${month}01`), B5: "Example Buyer", C5: `S${place}`, E5: "a", F5: 1200 };
        entries["Purchases.xlsx"][place] = { A5: serialOf(lastDay), B5: "Example Seller", C5: `P${place}`, E5: "o", F5: 60 };
      }
      return entries;
    };
    const packageTyped = async (typed, change = (entries) => entries) =>
      asAnyYearPackage(await todaysPackage(MARCH, change(everyMonth())), MARCH, { typed });

    it("opens for the year that the person answers to the day, or refuses the answer", async () => {
      const any = await packageTyped("2026-06-30");
      const question = await refusalOf(read(any));
      expect(question).toMatchObject({ name: "YearEndQuestionError", stated: null, suggested: MARCH });
      expect(question.message).toBe(
        "This workbook has a year end of 30 June 2026, but the dates of its entries are those of a year to 31 March 2026. What is the year end?",
      );
      for (const [yearEnd, words] of [
        ["2025-08-31", "31 August 2025"],
        ["2026-06-30", "30 June 2026"],
        ["2024-12-31", "31 December 2024"],
        ["2019-06-30", "30 June 2019"],
        ["2026-02-28", "28 February 2026"],
        ["2025-03-31", "31 March 2025"],
      ]) {
        const refusal = await refusalOf(read(any, { yearEnd }));
        expect(refusal).toBeInstanceOf(YearEndNotUsableError);
        expect(refusal.message).toBe(
          `The entries are dated 1 April 2025 to 31 March 2026, so they do not fit a year to ${words}. ` +
            "Choose the year end again, or correct the dates in the workbook.",
        );
      }
      for (const [yearEnd, words] of [
        ["2026-03-30", "30 March 2026"],
        ["2026-04-01", "1 April 2026"],
        ["2026-03-15", "15 March 2026"],
      ]) {
        await expect(read(any, { yearEnd })).rejects.toThrow(
          `A Company package runs in whole months, so its year does not end on ${words}. Choose the year end again, such as 31 March 2026.`,
        );
      }
      const { documentInfo } = (await read(any, { yearEnd: MARCH })).book;
      expect([documentInfo.periodCoveredStart, documentInfo.periodCoveredEnd]).toEqual(["2025-04-01", MARCH]);
    }, 300000);

    it("asks where the year end on the sheet is inside a month", async () => {
      const question = await refusalOf(read(await packageTyped("2026-03-30")));
      expect(question).toMatchObject({ name: "YearEndQuestionError", stated: null, suggested: MARCH });
      expect(question.message).toContain("year end of 30 March 2026, but a Company package runs in whole months");
    }, 120000);

    it("keeps the year with a late invoice and a prepayment outside it, and without a question", async () => {
      const any = await packageTyped(MARCH, (entries) => {
        entries["Purchases.xlsx"][1] = { ...entries["Purchases.xlsx"][1], A6: serialOf("2025-03-20"), B6: "Late", E6: "o", F6: 10 };
        entries["Purchases.xlsx"][12] = { ...entries["Purchases.xlsx"][12], A6: serialOf("2026-04-02"), B6: "Early", E6: "o", F6: 10 };
        return entries;
      });
      const { book, lines } = await read(any);
      expect(book.documentInfo.periodCoveredEnd).toBe(MARCH);
      expect(lines.filter(({ postingDate }) => postingDate < "2025-04-01" || postingDate > MARCH)).toHaveLength(2);
    }, 120000);

    it("offers both years where the tabs give one and the dates fit two", async () => {
      const lastNine = (entries) =>
        Object.fromEntries(
          Object.entries(entries).map(([file, byPlace]) => [
            file,
            Object.fromEntries(Object.entries(byPlace).filter(([place]) => place > 3)),
          ]),
        );
      const any = await packageTyped("2026-06-30", lastNine);
      const question = await refusalOf(read(any));
      expect(question).toMatchObject({ stated: "2026-06-30", suggested: MARCH });
      expect(question.message).toMatch(/Which year end is right\?$/);
      for (const yearEnd of ["2026-06-30", MARCH]) {
        expect((await read(any, { yearEnd })).book.documentInfo.periodCoveredEnd).toBe(yearEnd);
      }
    }, 120000);
  });

  it("asks for the year end where the sheet has none, and says where to type it where no entry gives one", async () => {
    const files = await todaysPackage("2026-10-31", entriesOfYear("2026-10-31"));
    const question = await refusalOf(read(await asAnyYearPackage(files, "2026-10-31", { typed: null })));
    expect(question).toMatchObject({ name: "YearEndQuestionError", stated: null, suggested: "2026-10-31" });

    const empty = await asAnyYearPackage(await todaysPackage("2026-10-31"), "2026-10-31", { typed: null });
    await expect(read(empty)).rejects.toThrow('Type it in cell M30 of the sheet "OpenAccounts" in Financialaccounts.xlsx');
  }, 120000);

  it("does not ask because of one entry with a wrong date", async () => {
    const entries = entriesOfYear("2026-04-30");
    entries["Sales.xlsx"][3] = { ...entries["Sales.xlsx"][1], A5: serialOf("2024-07-09") };
    const any = await asAnyYearPackage(await todaysPackage("2026-04-30", entries), "2026-04-30");
    expect((await read(any)).book.documentInfo.periodCoveredEnd).toBe("2026-04-30");
  }, 120000);

  it("names a tab as the person sees it, in the rows left out and in a refusal", async () => {
    const entries = entriesOfYear("2026-04-30");
    entries["Purchases.xlsx"][2] = { B9: "Example Seller", E9: "o", F9: 40 };
    const any = await asAnyYearPackage(await todaysPackage("2026-04-30", entries), "2026-04-30");
    expect((await read(any)).leftOut).toMatchObject([{ file: "Purchases.xlsx", sheet: "Month 02", row: 9, amount: 40 }]);

    const renamed = { ...any, "Sales.xlsx": await withTabs(any["Sales.xlsx"], (tab) => (tab === "Month 02" ? "June" : tab)) };
    await expect(read(renamed)).rejects.toThrow(
      'This is our Company package for the year to 30 April 2026, but the sheet "Month 02" is not in Sales.xlsx.',
    );
  }, 120000);

  it("lists nothing as typed over in a package that nobody changed, and a changed formula by the tab it is on", async () => {
    const any = await asAnyYearPackage(await todaysPackage("2026-04-30", entriesOfYear("2026-04-30")), "2026-04-30");
    expect((await read(any)).overtyped).toEqual({});
    const total = {
      ...any,
      "Sales.xlsx": await applyCellWrites(any["Sales.xlsx"], { "Month 02": { F1: 5 } }, { refreshFormulaResults: false }),
    };
    expect(Object.keys((await read(total)).overtyped)).toEqual(["Sales.xlsx!Month 02!F1"]);
  }, 120000);
});

describe("the package that was opened, in words", () => {
  it.each(SUPPORTED_WORKBOOK_LAYOUTS.filter(({ reads }) => reads))("names $id by what a person sees in it", ({ id, product, name }) => {
    expect(openedPackageInWords(product, id, "2026-04-05")).toBe(`${name}, year to 5 April 2026`);
  });

  it.each(["bst-latest", "taxi-latest"])("has the date that the sheet of %s shows, 5 April", async (example) => {
    const opened = await openWorkbookPackage(await workbookSetFromDirectory(resolve(ROOT, "examples", example)));
    expect(openedPackageInWords(opened.product, opened.layout, opened.yearEnd)).toMatch(/, year to 5 April 2027$/);
  });

  it("names a package of no known layout by its product", () => {
    expect(openedPackageInWords("ltd", null, "2026-03-31")).toBe("Company package, year to 31 March 2026");
  });
});

describe("a package with named month tabs and entries of another year", () => {
  const ownFiles = (example) => {
    const directory = resolve(ROOT, "examples", example);
    return Object.fromEntries(
      readdirSync(directory)
        .filter((file) => file.endsWith(".xlsx"))
        .map((file) => [file, readFileSync(resolve(directory, file))]),
    );
  };
  const readFiles = async (files, options = {}) => {
    const names = Object.keys(files);
    const bytes = names.length > 1 ? await zipOfPackage(files) : files[names[0]];
    return readBookSource(bytes, names.length > 1 ? "package.zip" : names[0], { products: PRODUCTS, ...options });
  };
  const periodOf = ({ book }) =>
    [book.documentInfo.periodCoveredStart, book.documentInfo.periodCoveredEnd].map((day) => String(day).slice(0, 10));

  it.each([
    ["bst-latest", "Admin", "B17", "2028-04-05", "2027-04-05", "2026-04-06"],
    ["taxi-latest", "Business Details", "N25", "2028-04-05", "2027-04-05", "2026-04-06"],
    ["se-latest", "Admin", "B17", "2028-04-05", "2027-04-05", "2026-04-06"],
    ["ltd-latest", "Admin", "F21", "2029-02-28", "2028-02-29", "2027-03-01"],
  ])(
    "%s is asked about, and has the answer as its year end to the day",
    async (example, sheet, cell, later, right, start) => {
      const files = ownFiles(example);
      const hub = Object.keys(files).find((name) => name === "Financialaccounts.xlsx") ?? Object.keys(files)[0];
      files[hub] = await applyCellWrites(files[hub], { [sheet]: { [cell]: serialOf(later) } }, { refreshFormulaResults: false });
      const question = await refusalOf(readFiles(files));
      expect(question).toBeInstanceOf(YearEndQuestionError);
      expect(question).toMatchObject({ stated: null, suggested: right });
      expect(periodOf(await readFiles(files, { yearEnd: right }))).toEqual([start, right]);
      for (const yearEnd of [later, `${right.slice(0, 4)}-08-31`]) {
        await expect(readFiles(files, { yearEnd })).rejects.toThrow(/^The entries are dated .* so they do not fit a year to /);
      }
    },
    240000,
  );
});

describe("the year end of a package with named month tabs", () => {
  const APRIL_TO_MARCH = { isCompany: false, monthIndex: 2 };
  const monthly = (counts) =>
    Object.entries(counts).flatMap(([month, count]) =>
      Array.from({ length: count }, (_, day) => `${month}-${String(day + 1).padStart(2, "0")}`),
    );

  it("is a Self Employed year to 31 December, though most of its entries fall in January to March", () => {
    const dates = monthly({ "2025-01": 20, "2025-02": 20, "2025-03": 20, "2025-07": 5, "2025-12": 5 });
    expect(yearEndOfNamedTabs({ ...APRIL_TO_MARCH, stated: "2025-12-31", dates })).toBe("2025-12-31");
  });

  it("stays the package's own where another year holds as many entries, and is asked for where one holds more", () => {
    const dates = monthly({ "2025-05": 4, "2026-05": 4 });
    expect(yearEndOfNamedTabs({ ...APRIL_TO_MARCH, stated: "2027-04-05", dates })).toBe("2027-04-05");
    const more = [...dates, "2025-06-01"];
    expect(() => yearEndOfNamedTabs({ ...APRIL_TO_MARCH, stated: "2027-04-05", dates: more })).toThrow(YearEndQuestionError);
    expect(yearEndOfNamedTabs({ ...APRIL_TO_MARCH, stated: "2027-04-05", dates: more, answer: "2026-04-05" })).toBe("2026-04-05");
    expect(() => yearEndOfNamedTabs({ ...APRIL_TO_MARCH, stated: "2027-04-05", dates: more, answer: "2026-04-06" })).toThrow(
      YearEndNotUsableError,
    );
  });

  it("is the package's own where it has no entry", () => {
    expect(yearEndOfNamedTabs({ isCompany: true, monthIndex: 1, stated: "2028-02-29", dates: [] })).toBe("2028-02-29");
  });
});

describe("a year end given with a file", () => {
  it("is refused where it is no date, and where the package has its own", async () => {
    const files = await todaysPackage("2026-04-30");
    await expect(read(files, { yearEnd: "2026-02-30" })).rejects.toThrow(YearEndNotUsableError);
    await expect(read(files, { yearEnd: "2026-04-30" })).rejects.toThrow("This file has its own year end");
  }, 60000);
});

describe("a package that a person changed", () => {
  it("is refused by the sheet that is missing, with no list for a single one", async () => {
    const files = await todaysPackage("2026-04-30");
    const renamed = { ...files, "Sales.xlsx": await withTabs(files["Sales.xlsx"], (tab) => (tab === "May" ? "May sales" : tab)) };
    const refusal = await refusalOf(read(renamed));
    expect(refusal).toBeInstanceOf(ChangedPackageError);
    expect(refusal.message).toBe(
      'This is our Company package for the year to 30 April 2026, but the sheet "May" is not in Sales.xlsx. ' +
        'If you renamed it, name it "May" again, save, and open the zip again. If you deleted it, open a copy of the file from before that.',
    );
    expect(refusal.details).toEqual([]);
  }, 60000);

  it("is refused by the file that is missing, the accounts file too", async () => {
    const files = await todaysPackage("2026-04-30");
    for (const without of ["Purchases.xlsx", "Financialaccounts.xlsx"]) {
      const reading = readBookSource(await zipOfPackage(files, { without: [without] }), "package.zip", { products: PRODUCTS });
      await expect(reading).rejects.toThrow(
        `${without} is not in this zip. Put all the workbooks of the package in one zip and open it again.`,
      );
    }
  }, 60000);

  it("is refused by the sheet that held the year end, in today's package and in the one for any year end", async () => {
    const files = await todaysPackage("2026-10-31", entriesOfYear("2026-10-31"));
    const any = await asAnyYearPackage(files, "2026-10-31");
    const without = async (hub, sheet) => withTabs(hub, (tab) => (tab === sheet ? "Old" : tab));
    const hub = "Financialaccounts.xlsx";
    await expect(read({ ...files, [hub]: await without(files[hub], "Admin") })).rejects.toThrow(`the sheet "Admin" is not in ${hub}`);
    await expect(read({ ...any, [hub]: await without(any[hub], "OpenAccounts") })).rejects.toThrow(
      `the sheet "OpenAccounts" is not in ${hub}`,
    );
    const { [hub]: gone, ...rest } = any;
    expect(gone).toBeDefined();
    await expect(read(rest)).rejects.toThrow(`${hub} is not in this zip.`);
  }, 60000);

  it("lists each sheet that is missing, however many there are", async () => {
    const files = await todaysPackage("2026-04-30");
    const changed = { ...files };
    for (const name of ["Purchases.xlsx", "Currentaccount.xlsx"]) changed[name] = await withTabs(files[name], (tab) => `${tab} old`);
    const { details, message, findings } = await refusalOf(read(changed));
    expect(message).toContain(`is not in Purchases.xlsx. ${findings.length - 1} more sheets or headings are missing or changed. If you`);
    expect(details).toHaveLength(findings.length);
    expect(details.length).toBeGreaterThan(20);
    expect(details).toEqual(findings.map(({ file, sheet }) => `${file}, sheet "${sheet}" is missing`));
  }, 60000);
});

describe("a package that we know and do not read yet", () => {
  const withYears = (firstYear, tab) => {
    const months = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
    const place = months.findIndex((month) => tab.endsWith(month));
    return place === -1 ? tab : `${tab}${String(firstYear + (place > 8 ? 1 : 0)).padStart(2, "0")}`;
  };

  it("is named by its year end: a Company package with the year in each tab name", async () => {
    const files = await todaysPackage("2026-03-31");
    const datedFrom = async (firstYear) =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(files).map(async ([name, bytes]) => [name, await withTabs(bytes, (tab) => withYears(firstYear, tab))]),
        ),
      );
    const refusal = await refusalOf(read(await datedFrom(23)));
    expect(refusal).toBeInstanceOf(OlderPackageError);
    expect(refusal).toMatchObject({ layout: "company-years", yearEnd: "2024-03-31" });
    expect(refusal.message).toMatch(/^This is one of our older packages: Company, year to 31 March 2024\. Your file is fine\./);

    expect(await refusalOf(read(await datedFrom(8)))).toMatchObject({ layout: "company-2009", yearEnd: "2009-03-31" });
  }, 60000);

  it.each([
    ["bst-latest", "bst-years"],
    ["taxi-latest", "taxi-years"],
  ])("is named by its tabs: %s with the year in each tab name", async (example, layout) => {
    const directory = resolve(ROOT, "examples", example);
    const name = readdirSync(directory).find((file) => file.endsWith(".xlsx"));
    const bytes = await withTabs(readFileSync(resolve(directory, name)), (tab) => withYears(22, tab));
    expect(await refusalOf(readBookSource(bytes, name, { products: PRODUCTS }))).toMatchObject({ layout, yearEnd: "2023-04-05" });
  });

  it("is named by its file names: a Self Employed package with a date in each", async () => {
    const dated = (files, date) => Object.fromEntries(files.map((file) => [`${file}${date}.xlsx`, Buffer.from("PK")]));
    const files = dated(["Financialaccounts", "Sales", "Purchases"], "050423");
    expect(await refusalOf(read(files))).toMatchObject({ layout: "se-years", yearEnd: "2023-04-05" });
    expect(layoutOfFileNames(["Sales050411.xlsx", "Purchases050411.xlsx"])).toMatchObject({
      layout: { id: "se-2008" },
      yearEnd: "2011-04-05",
    });
    expect(layoutOfFileNames(["Sales.xlsx", "Purchases.xlsx"])).toBeNull();
  });
});

describe("the layouts before today's, made from today's package", () => {
  const layoutOf = async (files) => (await openWorkbookPackage(await workbookSetFromZipBytes(await zipOfPackage(files)))).layout;
  const withoutSheet = (bytes, name) => withTabs(bytes, (tab) => (tab === name ? "Other" : tab));

  it("tells the Company packages apart", async () => {
    const files = await todaysPackage("2026-04-30");
    files["Financialaccounts.xlsx"] = await withoutSheet(files["Financialaccounts.xlsx"], "Journals");
    expect(await layoutOf(files)).toBe("company-2026-09");
    files["Purchases.xlsx"] = await withParts(files["Purchases.xlsx"], /^xl\/worksheets\/[^/]+\.xml$/, (xml) =>
      xml.replace(/<c r="AJ4"[^>]*>(?:(?!<\/c>)[\s\S])*<\/c>/, ""),
    );
    expect(await layoutOf(files)).toBe("company-2026-08");
    files["Vatreturns.xlsx"] = await withoutSheet(files["Vatreturns.xlsx"], "S06Y2");
    expect(await layoutOf(files)).toBe("company-2025");
  }, 60000);

  it("tells the Taxi Driver packages apart", async () => {
    const directory = resolve(ROOT, "examples/taxi-latest");
    const name = readdirSync(directory).find((file) => file.endsWith(".xlsx"));
    const taxiLayout = async (bytes) => (await openWorkbookPackage(await workbookSetFromWorkbook(name, bytes))).layout;
    const before = await applyCellWrites(
      readFileSync(resolve(directory, name)),
      { "Fixed Assets": { A46: "Vehicles under £12,000 bought after" } },
      { refreshFormulaResults: false },
    );
    expect(await taxiLayout(before)).toBe("taxi-2026-03");
    const worked = await withParts(before, /^xl\/worksheets\/[^/]+\.xml$/, (xml) =>
      xml.replace(/(<c r="A5"[^>]*>)(<v>)/, "$1<f>Admin!B5+1</f>$2"),
    );
    expect(await taxiLayout(worked)).toBe("taxi-2024");
  });
});

describe("an unchanged package of each layout in the list", () => {
  const openedFrom = async (set) => {
    try {
      const { layout, notRead } = await openWorkbookPackage(set);
      return { layout, notRead };
    } catch (error) {
      if (!(error instanceof OlderPackageError)) throw error;
      return { layout: error.layout, notRead: [] };
    }
  };

  it.each(SUPPORTED_WORKBOOK_LAYOUTS.map(({ id, product }) => [id, product]))(
    "says that it is %s, as a zip, in a folder of a zip and as a folder, and asks nothing",
    async (id, product) => {
      const files = await packageOfLayout(id);
      const expected = { layout: id, notRead: [] };
      expect(await openedFrom(await workbookSetFromZipBytes(await zipOfPackage(files)))).toEqual(expected);
      const inFolder = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [`GB Accounts/${name}`, bytes]));
      expect(await openedFrom(await workbookSetFromZipBytes(await zipOfPackage(inFolder)))).toEqual(expected);

      const directory = mkdtempSync(resolve(tmpdir(), "layout-"));
      try {
        for (const [name, bytes] of Object.entries(files)) writeFileSync(resolve(directory, name), bytes);
        const set = await workbookSetFromDirectory(directory);
        expect(await openedFrom(set)).toEqual(expected);
        const { reads } = SUPPORTED_WORKBOOK_LAYOUTS.find((layout) => layout.id === id);
        if (product !== "se" && product !== "ltd") return;
        const settled = await packageInFolder(set, product).catch((error) => error);
        if (reads) expect(settled.notRead).toEqual([]);
        else expect(settled).toMatchObject({ name: "OlderPackageError", layout: id });
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    60000,
  );

  it.each([["2024-01-31"], ["2024-02-29"], ["2024-03-31"], ["2013-06-30"]])(
    "names a Company package to %s, with its payroll in a file for each tax year, by its year end",
    async (yearEnd) => {
      const files = await companyWithYears(yearEnd);
      expect(Object.keys(files).filter((name) => name.startsWith("Payrollyearto"))).toHaveLength(yearEnd.endsWith("03-31") ? 1 : 2);
      expect(await refusalOf(read(files))).toMatchObject({ name: "OlderPackageError", layout: "company-years", yearEnd });
    },
    60000,
  );

  it("is known by a file name that only the older layout has, where the tabs are today's", async () => {
    const { "Payslips.xlsx": payslips, ...today } = await todaysPackage("2026-04-30");
    const replaced = (name) => refusalOf(read({ ...today, [name]: payslips }));
    expect(await replaced("Payrollyearto050423.xlsx")).toMatchObject({ name: "OlderPackageError", layout: "company-years", yearEnd: null });
    expect(await replaced("Payrollyearto050410.xlsx")).toMatchObject({ name: "OlderPackageError", layout: "company-2009" });
  }, 60000);

  it("is today's with one such file beside the one that took its place", async () => {
    const today = await todaysPackage("2026-04-30");
    const older = await companyWithYears("2024-03-31");
    const both = { ...today, "Payrollyearto050424.xlsx": older["Payrollyearto050424.xlsx"] };
    expect(await openedFrom(await workbookSetFromZipBytes(await zipOfPackage(both)))).toEqual({
      layout: "company-2026-12",
      notRead: ["Payrollyearto050424.xlsx"],
    });
  }, 60000);

  it("is still the older one with a second copy, or with a file that does not open", async () => {
    const files = await companyWithYears("2024-03-31");
    for (const more of [
      { "Purchases (1).xlsx": files["Sales.xlsx"] },
      { "old/Sales.xlsx": files["Purchases.xlsx"] },
      { "Sales.xlsx": Buffer.from("no") },
    ]) {
      expect(await refusalOf(read({ ...files, ...more }))).toMatchObject({ name: "OlderPackageError", yearEnd: "2024-03-31" });
    }
  }, 60000);
});

describe("a workbook that is none of ours", () => {
  it("is refused with the list of what we read", async () => {
    const directory = resolve(ROOT, "examples/bst-latest");
    const name = readdirSync(directory).find((file) => file.endsWith(".xlsx"));
    const other = await withTabs(readFileSync(resolve(directory, name)), (tab) => `${tab} 1`);
    const refusal = await refusalOf(readBookSource(other, "budget.xlsx", { products: PRODUCTS }));
    expect(refusal).toBeInstanceOf(UnknownBookSourceError);
    expect(refusal.message).toBe(
      "This is not one of our spreadsheets. We read our Basic Sole Trader, Self Employed, Taxi Driver and Company packages, and DIYA-GL books. " +
        "We also read an iXBRL accounts file.",
    );
  });
});

describe("the commands that read a workbook", () => {
  let directory;
  let zip;
  beforeAll(async () => {
    const files = await todaysPackage("2026-10-31", entriesOfYear("2026-10-31"));
    directory = mkdtempSync(resolve(tmpdir(), "year-end-"));
    zip = resolve(directory, "package.zip");
    const any = await asAnyYearPackage(files, "2026-10-31", { typed: "2026-04-30" });
    const hub = "Financialaccounts.xlsx";
    any[hub] = await applyCellWrites(any[hub], { OpenAccounts: { E2: "Example Company Ltd" } }, { refreshFormulaResults: false });
    writeFileSync(zip, await zipOfPackage(any));
  }, 60000);
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  // view serves until it is stopped, so it is read until it says that it serves.
  async function run(command, args) {
    const child = spawn(process.execPath, [`app/bin/${command}.js`, ...args]);
    const said = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => (said.stdout += chunk));
    child.stderr.on("data", (chunk) => {
      said.stderr += chunk;
      if (said.stderr.includes("Serving on 127.0.0.1")) child.kill();
    });
    const status = await new Promise((resolvePromise) => child.on("close", (code) => resolvePromise(code)));
    return { status, ...said };
  }

  const OCTOBER = /year to 31 October 2026, as company-any/;
  const bookIn = (out) => readFileSync(resolve(out, "book.toml"), "utf8");
  it.each([
    ["export", (out) => ["--file", zip, "--output-dir", out], (ran) => expect(ran.stdout).toMatch(OCTOBER)],
    ["link", () => [zip], (ran) => expect(ran.stdout).toMatch(/^https:\/\/diya-gl\.co\.uk\/ltd\.html#book=/)],
    ["view", () => [zip, "--no-open"], (ran) => expect(ran.stdout).toMatch(/\/ltd\.html#book=/)],
    [
      "write-workbook",
      (out) => ["--file", zip, "--output-dir", out, "--zip"],
      (ran) => expect(ran.stdout).toMatch(/Written: .*2026-10-31.*\.zip/),
    ],
    [
      "roll-forward",
      (out) => ["--data", zip, "--output-dir", out],
      (ran, out) => expect(bookIn(out)).toMatch(/periodCoveredEnd = "?2027-10-31/),
    ],
  ])(
    "%s says to run again with --year-end, and reads the package with it",
    async (command, argsFor, check) => {
      const out = resolve(directory, command);
      const asked = await run(command, argsFor(out));
      expect(asked.status).toBe(1);
      expect(asked.stderr.trim().split("\n")).toEqual([
        expect.stringMatching(/^This workbook has a year end of 30 April 2026/),
        "Run the command again with --year-end 2026-10-31.",
      ]);
      const answered = await run(command, [...argsFor(out), "--year-end", "2026-10-31"]);
      expect(answered.stderr).not.toContain("--year-end");
      check(answered, out);
    },
    120000,
  );

  it("refuse a year end that does not fit the entries, as the assistant's tool does, and the tool takes the right one", async () => {
    const words = "The entries are dated 3 November 2025 to 5 October 2026, so they do not fit a year to 31 August 2026.";
    const ran = await run("export", ["--file", zip, "--output-dir", resolve(directory, "refused"), "--year-end", "2026-08-31"]);
    expect(ran.status).toBe(1);
    expect(ran.stderr).toContain(words);
    const extract = (yearEnd) => TOOLS.extract_book.handler(createSession(), { path: zip, yearEnd });
    await expect(extract("2026-08-31")).rejects.toThrow(words);
    await expect(extract("2026-10-30")).rejects.toThrow("its year does not end on 30 October 2026");
    expect((await extract("2026-10-31")).book.documentInfo.periodCoveredEnd).toBe("2026-10-31");
  }, 120000);

  it.each([
    ["link", ["examples/basic-taxi-driver"]],
    ["view", ["examples/basic-taxi-driver", "--no-open"]],
    ["roll-forward", ["--data", "examples/basic-taxi-driver", "--output-dir", "never-written"]],
    ["write-workbook", ["--data", "examples/basic-taxi-driver", "--output-dir", "never-written"]],
  ])("%s refuses --year-end with a book directory, which has its own", async (command, args) => {
    const ran = await run(command, [...args, "--year-end", "2026-10-31"]);
    expect(ran.status).toBe(1);
    expect(ran.stderr).toMatch(/--year-end goes with/);
  });
});
