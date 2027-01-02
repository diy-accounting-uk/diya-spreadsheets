// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// book-needs.test.js — a book names the fields that change its figures. One
// that this version does not know leaves the book open, shown and saved, and
// every figure of it held back in the words that the book gives.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

import { KNOWN_NEEDS, NEEDS_FIELD, UnknownNeedError, unknownNeeds, withNeedsStated } from "../lib/book-needs.js";
import { canonicalBookToml } from "../lib/diya-gl-canonical.js";
import * as engine from "../lib/diya-gl-engine.js";
import { readBookSource, writeBookJson, writeDiyaGlZip } from "../lib/diya-gl-interchange.js";
import { FINAL_TRADING_DATE_FIELD } from "../lib/final-trading-date.js";
import { bankLedgerBalance, bankReconciliation } from "../lib/diya-gl-reconcile.js";
import { ledgerReport } from "../lib/ledger-reports.js";
import { directorsLoanStatement, dividendsAgainstReserves } from "../lib/directors-loan.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { smallBook } from "./helpers/layout-books.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PRODUCTS = ["bst", "taxi", "se", "ltd"];
const WORDS = "the tide at the quay";
// What another product has no answer for, whatever its book needs.
const COMPANY_ALONE = new Set([
  "trialBalanceReport",
  "yearEndPostings",
  "directorsLoanStatement",
  "dividendsAgainstReserves",
  "deriveCompanyTax",
  "companyTaxFromResults",
]);
const HELD = `These records use ${WORDS}, which this version of DIYA-GL cannot work out yet. Update DIYA-GL, or reload the page. Your records are not changed.`;

const read = (json) => readBookSource(new TextEncoder().encode(json), "book.json");

/** A small book that needs something no version has, read as a person's file is. */
async function needing(product, needs = { quaysideTide: WORDS }) {
  const { book, lines } = smallBook(product);
  const dated = JSON.parse(JSON.stringify(book).replaceAll("T00:00:00.000Z", ""));
  return read(writeBookJson({ ...dated, documentInfo: { ...dated.documentInfo, [NEEDS_FIELD]: needs } }, lines));
}

describe("the needs that the writer states", () => {
  const ended = () => {
    const { book } = smallBook("bst");
    return { ...book, entityInformation: { ...book.entityInformation, [FINAL_TRADING_DATE_FIELD]: "2026-01-31" } };
  };

  const STATED = {
    finalTradingDate: { field: "entityInformation.diya-gl:finalTradingDate", words: "the final date of trading", statedFrom: "9.0.0" },
  };

  it("leave out the final date of trading, in each form and in a book that came with it", async () => {
    expect(canonicalBookToml(ended())).not.toContain(NEEDS_FIELD);
    expect(JSON.parse(writeBookJson(ended(), [])).book.documentInfo).not.toHaveProperty(NEEDS_FIELD);
    const { book } = await needing("bst", { finalTradingDate: "the final date of trading" });
    expect(canonicalBookToml(book)).not.toContain(NEEDS_FIELD);
  });

  it("name each field that a writer states and the book has, and go when the field goes", () => {
    const stated = withNeedsStated(ended(), STATED);
    expect(stated.documentInfo[NEEDS_FIELD]).toEqual({ finalTradingDate: "the final date of trading" });
    expect(withNeedsStated(smallBook("bst").book, STATED).documentInfo).not.toHaveProperty(NEEDS_FIELD);
    const { [FINAL_TRADING_DATE_FIELD]: _gone, ...entityInformation } = stated.entityInformation;
    expect(withNeedsStated({ ...stated, entityInformation }, STATED).documentInfo).not.toHaveProperty(NEEDS_FIELD);
  });

  it("keep a name that this version does not know, beside one that a writer states and alone", async () => {
    const { book } = await needing("bst");
    const both = { ...book, entityInformation: { ...book.entityInformation, [FINAL_TRADING_DATE_FIELD]: "2026-01-31" } };
    expect(withNeedsStated(both).documentInfo[NEEDS_FIELD]).toEqual({ quaysideTide: WORDS });
    expect(withNeedsStated(both, STATED).documentInfo[NEEDS_FIELD]).toEqual({
      finalTradingDate: "the final date of trading",
      quaysideTide: WORDS,
    });
  });

  it("start with a release after the one that first works the field out, or with a field that no release works out", () => {
    const later = (one, other) => one.localeCompare(other, "en", { numeric: true }) > 0;
    const startsTooSoon = ({ since, statedFrom }) => statedFrom !== undefined && since !== undefined && !later(statedFrom, since);
    expect(Object.entries(KNOWN_NEEDS).filter(([, need]) => startsTooSoon(need))).toEqual([]);
    expect(startsTooSoon({ since: "1.2.140", statedFrom: "1.2.140" })).toBe(true);
    expect(startsTooSoon({ since: "1.2.140", statedFrom: "1.2.99" })).toBe(true);
    expect(startsTooSoon({ since: "1.2.99", statedFrom: "1.2.100" })).toBe(false);
    expect(startsTooSoon({ statedFrom: "1.2.140" })).toBe(false);
    expect(startsTooSoon({ since: "1.2.140" })).toBe(false);
  });

  it("name fields that the schema has", () => {
    const schema = JSON.parse(
      readFileSync(resolve(ROOT, "web/spreadsheets.diyaccounting.co.uk/public/schema/diya-gl-book-v5.schema.json"), "utf8"),
    );
    for (const [name, { field, words }] of Object.entries(KNOWN_NEEDS)) {
      const [table, key] = field.split(".");
      expect(schema.properties[table].properties[key], name).toBeDefined();
      expect(words.length, name).toBeGreaterThan(0);
    }
  });

  it("hold no figure back when this version knows them all", async () => {
    const { book, lines } = await needing("bst", { finalTradingDate: "the final date of trading" });
    expect(unknownNeeds(book)).toEqual([]);
    const taxData = await engine.loadTaxDataForBook(book);
    expect(Object.keys(engine.calculateFromDiyaGl(book, lines, "bst", taxData, engine.diyaGlToScenario(book, lines, "bst")))).not.toEqual(
      [],
    );
  });
});

it.each(["constructor", "toString", "valueOf"])("a need named %s is held back and saved, as any other", async (name) => {
  const { book, lines } = await needing("bst", { [name]: WORDS });
  expect(unknownNeeds(book)).toEqual([{ name, words: WORDS }]);
  expect(() => engine.spendByCategory(book, lines)).toThrow(HELD);
  expect((await read(writeBookJson(book, lines))).book.documentInfo[NEEDS_FIELD]).toEqual({ [name]: WORDS });
  expect(canonicalBookToml(book)).toContain(`"${name}" = "${WORDS}"`);
});

describe.each(PRODUCTS)("a %s book that needs what this version does not know", (product) => {
  it("opens with its lines, and is saved with the need", async () => {
    const source = await needing(product);
    expect(source.lines).toHaveLength(smallBook(product).lines.length);
    expect(source.unknown).toBeUndefined();
    const again = await read(writeBookJson(source.book, source.lines));
    expect(again.book.documentInfo[NEEDS_FIELD]).toEqual({ quaysideTide: WORDS });
    const zipped = await readBookSource(await writeDiyaGlZip(source), "book.zip");
    expect(zipped.book.documentInfo[NEEDS_FIELD]).toEqual({ quaysideTide: WORDS });
  });

  it("gives no figure, report, check or workbook", async () => {
    const { book, lines } = await needing(product);
    const taxData = await engine.loadTaxDataForBook(book);
    const period = { start: "2025-04-06", end: "2025-07-05" };
    const asked = {
      calculateFromDiyaGl: () => engine.calculateFromDiyaGl(book, lines, product, taxData, {}),
      calculateLinkCells: () => engine.calculateLinkCells(book, lines, product, taxData, {}),
      diyaGlToScenario: () => engine.diyaGlToScenario(book, lines, product),
      figureLines: () => engine.figureLines({ book, lines, product, productMod: engine.productModule(product), taxData }),
      runBookChecks: () => engine.runBookChecks({ book, lines, taxData, results: {} }),
      monthEndStatus: () => engine.monthEndStatus(book, lines),
      trialBalance: () => engine.trialBalance(book, lines),
      trialBalanceReport: () => engine.trialBalanceReport(book, lines, taxData),
      trialBalanceAccountLines: () => engine.trialBalanceAccountLines(book, lines, lines[0].accountMainID),
      yearEndPostings: () => engine.yearEndPostings(book, lines, taxData),
      nominalLedger: () => engine.nominalLedger(book, lines, lines[0].accountMainID),
      dayBook: () => engine.dayBook(book, lines, "sales"),
      statement: () => engine.statement(book, lines, "sales", "Example Customer"),
      statements: () => engine.statements(book, lines, "sales"),
      topCounterparties: () => engine.topCounterparties(book, lines, "sales"),
      spendByCategory: () => engine.spendByCategory(book, lines),
      agedBalances: () => engine.agedBalances(book, lines, "sales"),
      projectCosts: () => engine.projectCosts(book, lines),
      ledgerReport: () => ledgerReport(book, lines, taxData, { report: "cashFlow" }),
      bankLedgerBalance: () => bankLedgerBalance(book, lines, "current-account", "2026-03-31"),
      bankReconciliation: () => bankReconciliation(book, lines, { account: "current-account", date: "2026-03-31" }),
      payeReport: () => engine.payeReport(book, lines),
      payeByTaxMonth: () => engine.payeByTaxMonth(book, lines),
      cisReport: () => engine.cisReport(book, lines),
      cisDeductedByTaxMonth: () => engine.cisDeductedByTaxMonth(book, lines),
      p11dReport: () => engine.p11dReport(book),
      accountsFacts: () => engine.accountsFacts({}, book),
      averageEmployees: () => engine.averageEmployees(book, lines),
      directorsLoanStatement: () => directorsLoanStatement(book, lines, taxData),
      dividendsAgainstReserves: () =>
        dividendsAgainstReserves({ ...book, dividends: [{ boardMeetingDate: "2026-03-31", amount: 1 }] }, lines, taxData),
      deriveVatReturn: () => engine.deriveVatReturn(book, lines, { periodEnd: "2025-06-30" }),
      deriveCompanyTax: () => engine.deriveCompanyTax(book, lines),
      companyTaxFromResults: () => engine.companyTaxFromResults(book, lines, taxData, {}),
      deriveItsaQuarterlyUpdate: () => engine.deriveItsaQuarterlyUpdate(book, lines, { periodEndDate: period.end }),
      deriveItsaAnnualSubmission: () => engine.deriveItsaAnnualSubmission(book, lines),
      deriveUkPropertyPeriod: () =>
        engine.deriveUkPropertyPeriod(book, lines, { periodStartDate: period.start, periodEndDate: period.end }),
      deriveUkPropertyAnnual: () => engine.deriveUkPropertyAnnual(book, lines),
      deriveForeignPropertyPeriod: () =>
        engine.deriveForeignPropertyPeriod(book, lines, { periodStartDate: period.start, periodEndDate: period.end }),
      deriveForeignPropertyAnnual: () => engine.deriveForeignPropertyAnnual(book, lines),
      saveWorkbookFiles: () => engine.saveWorkbookFiles(book, lines),
      saveWorkbook: () => engine.saveWorkbook(book, lines),
      savePackageZip: () => engine.savePackageZip(book, lines),
      rollForward: () => rollForward(book, lines, taxData),
    };
    for (const [name, ask] of Object.entries(asked)) {
      if (COMPANY_ALONE.has(name) && product !== "ltd") continue;
      const answer = await (async () => ask())().then(
        () => "a figure",
        (error) => error,
      );
      expect(answer, name).toBeInstanceOf(UnknownNeedError);
      expect(answer.message, name).toBe(HELD);
    }
  }, 30000);
});

it("says the same for a page, and lists more than one", async () => {
  const { book } = await needing("bst", { quaysideTide: WORDS, moonPhase: "the phase of the moon" });
  let held;
  try {
    engine.p11dReport(book);
  } catch (error) {
    held = error;
  }
  expect(held.needs.map(({ name }) => name)).toEqual(["quaysideTide", "moonPhase"]);
  expect(held.inPlainWords).toBe(
    `These records use ${WORDS} and the phase of the moon, which this page cannot work out yet. Reload the page. Your records are not changed.`,
  );
});

describe("the commands and the tools", () => {
  let dir;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "book-needs-"));
    const { book, lines } = await needing("se");
    writeFileSync(join(dir, "book.json"), writeBookJson(book, lines));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("write the book and its lines, and no report", () => {
    const out = join(dir, "out");
    const { status, stderr } = spawnSync(
      process.execPath,
      [resolve(ROOT, "app/bin/export.js"), "--file", join(dir, "book.json"), "--output-dir", out],
      {
        encoding: "utf8",
      },
    );
    expect(stderr).toContain(HELD);
    expect(status).toBe(0);
    expect(["book.toml", "lines.jsonl", "report.json", "bookchecks.json"].map((name) => existsSync(join(out, name)))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("write no workbook, and say why in one line", () => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [resolve(ROOT, "app/bin/write-workbook.js"), "--file", join(dir, "book.json"), "--output-dir", join(dir, "workbook")],
      { encoding: "utf8" },
    );
    expect(stderr).toBe(`${HELD}\n`);
    expect(status).toBe(1);
  });

  it("open, edit and save the book, and answer every report in the same words", async () => {
    const session = createSession();
    const opened = await TOOLS.extract_book.handler(session, { path: join(dir, "book.json") });
    expect(opened).toMatchObject({ report: null, bookChecks: null, figuresHeldBack: HELD });
    const sale = opened.lines.find(({ sourceJournalID }) => sourceJournalID === "sales");
    const edited = await TOOLS.edit_lines.handler(session, {
      edits: [{ edit: "changeLineAmount", params: { entryNumber: sale.entryNumber, newAmount: 100 } }],
    });
    expect(edited).toMatchObject({ report: null, movedFigures: [], figuresHeldBack: HELD });
    const saved = await TOOLS.save_workbook.handler(session, { format: "diya-gl-zip" });
    const again = await readBookSource(new Uint8Array(Buffer.from(saved.base64, "base64")), saved.filename);
    expect(again.lines.find(({ entryNumber }) => entryNumber === sale.entryNumber).amount).toBe(100);
    expect(again.book.documentInfo[NEEDS_FIELD]).toEqual({ quaysideTide: WORDS });
    for (const [tool, params] of [
      ["report", {}],
      ["checks", {}],
      ["ledger", { report: "spend" }],
      ["reconciliation", { kind: "bank" }],
      ["save_workbook", { format: "zip" }],
      ["roll_forward", {}],
    ]) {
      await expect((async () => TOOLS[tool].handler(session, params))(), tool).rejects.toThrow(HELD);
    }
    expect((await TOOLS.lines.handler(session, {})).lines.length).toBeGreaterThan(0);
  }, 60000);
});
