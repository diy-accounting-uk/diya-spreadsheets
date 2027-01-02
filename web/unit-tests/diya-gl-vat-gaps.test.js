// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/diya-gl-vat-gaps.test.js
//
// vat-gaps.js is a classic browser script; it runs here in a bare context the way the page runs it.
// The boxes of two books together are worked out by hand.

import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import * as engine from "../../app/lib/diya-gl-engine.js";

let gaps;
beforeAll(() => {
  const context = createContext({ TextEncoder, btoa, URLSearchParams });
  context.window = context;
  ["submit-handoff.js", "vat-gaps.js"].forEach((name) => {
    const file = resolve(process.cwd(), "web/diya-gl.co.uk/public", name);
    runInContext(readFileSync(file, "utf8"), context, { filename: file });
  });
  gaps = context.DiyaGlVatGaps;
});

const bookOf = (yearEnd) => engine.buildNewBook({ product: "ltd", businessName: "Alder", yearEnd, vatRegistered: true });
const line = (entryNumber, sourceJournalID, postingDate, amount, more) => ({
  entryNumber,
  sourceJournalID,
  postingDate,
  accountMainID: sourceJournalID === "sales" ? "sales-product-a" : "stock-and-materials",
  amount,
  documentType: "invoice",
  detailComment: "Somebody",
  taxCode: "S",
  taxRate: 0.2,
  ...more,
});
const vatOf = ({ book, lines }, periodEnd) => engine.deriveVatReturn(book, lines, { periodEnd });

describe("the days that a book does not cover, in words", () => {
  const vat = { periodStart: "2026-02-01", periodEnd: "2026-04-30" };
  it.each([
    [{ from: "2026-04-01", to: "2026-04-30", lines: 0 }, "ends on 31 March 2026. It holds nothing for 1 to 30 April 2026."],
    [{ from: "2026-04-30", to: "2026-04-30", lines: 1 }, "ends on 29 April 2026. It holds 1 line for 30 April 2026."],
    [{ from: "2026-02-01", to: "2026-03-31", lines: 0 }, "starts on 1 April 2026. It holds nothing for 1 February to 31 March 2026."],
  ])("%o", (gap, words) => {
    expect(gaps.statement({ ...vat, notCovered: [gap] })).toContain(words);
  });

  it("says nothing of a return inside the year", () => {
    expect(gaps.statement({ ...vat, notCovered: [] })).toBe("");
  });
});

describe("the lines of another book", () => {
  const own = { lines: [line("A-1", "sales", "2026-03-10", 1200)] };
  const next = {
    lines: [line("B-1", "sales", "2026-04-10", 1200), line("B-2", "purchases", "2026-04-11", 60), line("B-3", "sales", "2026-05-10", 6000)],
  };
  beforeAll(() => {
    own.book = bookOf("2026-03-31");
    next.book = bookOf("2027-03-31");
  });
  const both = async (first) => gaps.withOtherBook({ engine }, first, await vatOf(first, "2026-04-30"), next);

  it("adds the lines of those days alone, and the boxes hold both books", async () => {
    const { vat, added } = await both(own);
    expect(added).toBe(2);
    expect(Object.values({ ...vat.boxes }).sort()).toEqual([400, 0, 400, 10, 390, 2000, 50, 0, 0].sort());
    expect(vat.hmrc).toMatchObject({ vatDueSales: 400, vatReclaimedCurrPeriod: 10, netVatDue: 390, totalValueSalesExVAT: 2000 });
    expect(vat.lines.box1.map((one) => one.entryNumber)).toEqual(["A-1", "B-1"]);
  });

  it("counts a sale that both books have once", async () => {
    const copied = line("A-2", "sales", "2026-04-10", 1200, { "diya-gl:vatPeriodEnd": "2026-04-30" });
    const { vat, added } = await both({ ...own, lines: [...own.lines, copied] });
    expect(added).toBe(1);
    expect(vat.boxes).toMatchObject({ box1: 400, box4: 10, box6: 2000 });
  });

  it("gives the whole-pound totals of both before they are rounded, for a caller that adds more", async () => {
    const inYear = { ...own, lines: [line("A-1", "sales", "2026-03-10", 120.48)] };
    const after = { ...next, lines: [line("B-1", "sales", "2026-04-10", 60.48)] };
    const { vat } = await gaps.withOtherBook({ engine }, inYear, await vatOf(inYear, "2026-04-30"), after);
    expect(vat.hmrcExact.totalValueSalesExVAT).toBeCloseTo(100.4 + 50.4, 6);
    expect(vat.hmrc.totalValueSalesExVAT).toBe(151);
  });

  it("names a sale of the other book that is entered as a debit", async () => {
    const debit = line("B-4", "sales", "2026-04-12", 240, { debitCreditCode: "D" });
    const { vat } = await gaps.withOtherBook({ engine }, own, await vatOf(own, "2026-04-30"), { ...next, lines: [...next.lines, debit] });
    expect(vat.sideUnclear.map((one) => one.entryNumber)).toEqual(["B-4"]);
  });
});

// Each purchase of a sub-contractor is without VAT, so 20% of it is what box 1 and box 4 each lack.
describe("two books that are read from workbooks, with construction purchases that have no VAT", () => {
  const PERIOD_END = "2026-04-30";
  const bill = (entryNumber, postingDate, amount, more) =>
    line(entryNumber, "purchases", postingDate, amount, { accountMainID: "subcontractors", taxCode: "E", taxRate: 0, ...more });
  const credit = (...given) => bill(...given, { documentType: "credit-note" });
  const ownOf = (...lines) => ({ book: engine.asReadFromWorkbook(bookOf("2026-03-31"), "ltd"), lines });
  const nextOf = (...lines) => ({ book: engine.asReadFromWorkbook(bookOf("2027-03-31"), "ltd"), lines });
  const SALE = line("SAL-0001", "sales", "2026-03-10", 1200);
  const NEXT_SALE = line("SAL-0001", "sales", "2026-04-10", 1200);
  const joined = async (own, other) => (await gaps.withOtherBook({ engine }, own, await vatOf(own, PERIOD_END), other)).vat;
  const plain = (value) => JSON.parse(JSON.stringify(value));

  it("adds up the VAT of a bill in each, and says which book each bill is in", async () => {
    const vat = await joined(ownOf(SALE, bill("PUR-0001", "2026-03-12", 3000)), nextOf(NEXT_SALE, bill("PUR-0001", "2026-04-12", 1000)));
    expect(plain(vat.reverseChargeUnsaid)).toEqual({ entryNumbers: ["PUR-0001", "PUR-0001"], vat: 800 });
    expect(vat.workbookDifference).toBe(
      "2 construction purchases have no VAT (PUR-0001 in the DIYA-GL book to 31 March 2026; PUR-0001 in the DIYA-GL book to 31 March 2027), " +
        "and a workbook has no cell for the reverse charge. If their invoices say that the reverse charge applies, " +
        "box 1 and box 4 are each £800.00 too low: add the VAT of those bills to both. Box 5 is the same.",
    );
    expect(vat.boxes).toMatchObject({ box1: 400, box4: 0, box6: 2000, box7: 4000 });
  });

  it.each([
    ["the other book", [SALE], [NEXT_SALE, bill("PUR-0002", "2026-04-12", 1000)], 200, "PUR-0002 in the DIYA-GL book to 31 March 2027"],
    ["the first book", [SALE, bill("PUR-0003", "2026-03-12", 3000)], [NEXT_SALE], 600, "PUR-0003 in the DIYA-GL book to 31 March 2026"],
  ])("says the bill that %s alone has", async (_name, own, next, unsaid, named) => {
    const vat = await joined(ownOf(...own), nextOf(...next));
    expect(vat.reverseChargeUnsaid.vat).toBe(unsaid);
    expect(vat.workbookDifference).toContain(`1 construction purchase has no VAT (${named})`);
    expect(vat.workbookDifference).toContain(`each £${unsaid}.00 too low`);
  });

  it("says that the boxes are too high when a credit note in one is more than the bill in the other", async () => {
    const vat = await joined(ownOf(SALE, bill("PUR-0001", "2026-03-12", 1000)), nextOf(NEXT_SALE, credit("PUR-0001", "2026-04-12", 2500)));
    expect(plain(vat.reverseChargeUnsaid)).toEqual({ entryNumbers: ["PUR-0001", "PUR-0001"], vat: -300 });
    expect(vat.workbookDifference).toContain("each £300.00 too high");
    expect(vat.workbookDifference).not.toContain("too low");
  });

  it("says nothing when the credit note in one takes off the whole bill in the other", async () => {
    const vat = await joined(ownOf(SALE, bill("PUR-0001", "2026-03-12", 1000)), nextOf(NEXT_SALE, credit("PUR-0001", "2026-04-12", 1000)));
    expect(vat).not.toHaveProperty("reverseChargeUnsaid");
    expect(vat.workbookDifference).toBeNull();
    expect(vat.notes.join(" ")).not.toContain("no VAT (");
  });

  it("names the purchases of a book whose own come to nil, beside a bill of the other", async () => {
    const own = ownOf(SALE, bill("PUR-0001", "2026-03-12", 500), credit("PUR-0002", "2026-03-13", 500));
    expect(await vatOf(own, PERIOD_END)).not.toHaveProperty("reverseChargeUnsaid");
    const vat = await joined(own, nextOf(NEXT_SALE, bill("PUR-0001", "2026-04-12", 1000)));
    expect(plain(vat.reverseChargeUnsaid)).toEqual({ entryNumbers: ["PUR-0001", "PUR-0002", "PUR-0001"], vat: 200 });
    expect(vat.workbookDifference).toContain("PUR-0001, PUR-0002 in the DIYA-GL book to 31 March 2026; PUR-0001 in");
  });

  it("says how the boxes of each part from its workbook, with the book, before the purchases", async () => {
    const wages = (entryNumber, postingDate, amount) => line(entryNumber, "purchases", postingDate, amount, { taxCode: "NA", taxRate: 0 });
    const own = ownOf(SALE, wages("PUR-0001", "2026-03-12", 100));
    const next = nextOf(NEXT_SALE, wages("PUR-0001", "2026-04-12", 70), bill("PUR-0002", "2026-04-13", 1000));
    const vat = await joined(own, next);
    expect(vat.workbookDifference).toMatch(
      /^The DIYA-GL book to 31 March 2026: .*box 7 £0 \(workbook £100\)\. The DIYA-GL book to 31 March 2027: .*box 7 £1,000 \(workbook £1,070\)\. 1 construction purchase /,
    );
    expect(vat.boxes.box7).toBe(1000);
    expect(vat.workbookBoxes.box7).toBe(1170);
    expect(vat.workbookBoxes.box1).toBe(vat.boxes.box1);
    expect(vat.followsTaxCodes).toBe(true);
  });
});

describe("what the return of two books says of each", () => {
  const SALE = line("A-1", "sales", "2026-03-10", 1200);
  const joinedWith = async (...lines) => {
    const own = { book: bookOf("2026-03-31"), lines: [SALE] };
    return (await gaps.withOtherBook({ engine }, own, await vatOf(own, "2026-04-30"), { book: bookOf("2027-03-31"), lines })).vat;
  };

  it("keeps a note that both have once, and names the book of any other", async () => {
    const vat = await joinedWith(line("B-1", "sales", "2026-04-10", 500, { taxCode: "Z", taxRate: 0 }));
    const startingWith = (words) => vat.notes.filter((note) => note.startsWith(words));
    expect(startingWith("The boxes count from 1 February 2026.")).toHaveLength(1);
    expect(startingWith("Boxes 1 to 5 are to the penny")).toHaveLength(1);
    expect(startingWith("The DIYA-GL book to 31 March 2026: Every sales and purchases line")).toHaveLength(1);
    expect(startingWith("The DIYA-GL book to 31 March 2027: Each line's VAT follows its tax code")).toHaveLength(1);
    expect(vat.followsTaxCodes).toBe(true);
  });

  it("does not say that the days which the other book answered are in no box", async () => {
    const vat = await joinedWith(line("B-1", "sales", "2026-04-10", 1200));
    expect(vat.notes.join(" ")).not.toContain("outside the book's year");
    expect(vat.workbookDifference).toBeNull();
    expect(vat).not.toHaveProperty("warnings");
    expect(vat).not.toHaveProperty("workbookParts");
  });

  it("marks no box as another than the workbook's for the rounding of the sum", async () => {
    const own = { book: bookOf("2026-03-31"), lines: [line("A-1", "sales", "2026-03-10", 120.48)] };
    const other = { book: bookOf("2027-03-31"), lines: [line("B-1", "sales", "2026-04-10", 60.48)] };
    const { vat } = await gaps.withOtherBook({ engine }, own, await vatOf(own, "2026-04-30"), other);
    expect({ ...vat.workbookBoxes }).toEqual({ ...vat.boxes });
  });

  it("names a line of the other book that is in no box", async () => {
    const vat = await joinedWith(line("B-9", "bank", "2026-04-15", 60, { accountMainID: "bank-current", taxAmount: 10 }));
    expect(vat.leftOut.map((one) => one.entryNumber)).toEqual(["B-9"]);
  });
});

describe("the lines in no box", () => {
  const format = { date: (day) => day, money: (amount) => `£${amount}` };
  it("names each with its amount and the reason, as text", () => {
    const leftOut = [
      { entryNumber: "T-9", date: "2026-02-03", counterparty: "<b>HMRC</b>", amount: 120, reason: "It is outside the scope of VAT." },
    ];
    const html = gaps.leftOutHtml({ leftOut }, format);
    expect(html).toContain("2026-02-03, &lt;b&gt;HMRC&lt;/b&gt;");
    expect(html).toContain("£120");
    expect(html).toContain("It is outside the scope of VAT.");
  });

  it("is nothing when every line is in a box", () => {
    expect(gaps.leftOutHtml({ leftOut: [] }, format)).toBe("");
  });
});
