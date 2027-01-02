// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// paye-report.test.js — the PAYE a Company book's payroll owes HMRC for each
// tax month (the 6th to the 5th), by employee and in total, against the
// payments coded to HMRC PAYE; a month paid after its due day, the 22nd of
// the month it ends in, warns.

import { describe, it, expect } from "vitest";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { loadDiyaGlData, extractTaxDataFromBook } from "../lib/diya-gl-loader.js";
import { payeReport, payeByTaxMonth, taxMonthOf, payeDueDay } from "../lib/paye-report.js";
import { runBookChecks } from "../lib/book-checks.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "precision-code-ltd", "full"));

// The book's April and May 2025 payroll, and one PAYE payment for each month:
// April's paid on 19 May, May's on the given day.
function twoMonths(mayPaidOn) {
  const payroll = lines.filter((line) => line.sourceJournalID === "payroll" && /^2025-0[45]-/.test(line.postingDate));
  const [aprilPayment, mayPayment] = lines.filter((line) => line["diya-gl:bankCode"] === "RP");
  const others = lines.filter((line) => line.sourceJournalID !== "payroll" && line["diya-gl:bankCode"] !== "RP");
  return [...others, ...payroll, { ...aprilPayment, postingDate: "2025-05-19" }, { ...mayPayment, postingDate: mayPaidOn }];
}

describe("the tax month calendar", () => {
  it("runs a tax month from the 6th to the 5th and makes its PAYE due on the 22nd of the month it ends in", () => {
    expect(["2025-04-05", "2025-04-06", "2025-05-05", "2025-05-06"].map(taxMonthOf)).toEqual(["2025-03", "2025-04", "2025-04", "2025-05"]);
    expect(payeDueDay("2025-04")).toBe("2025-05-22");
    expect(payeDueDay("2025-12")).toBe("2026-01-22");
  });
});

describe("a Company book with two months of payroll and the second month's PAYE paid late", () => {
  const late = twoMonths("2025-06-30");
  const report = payeReport(book, late);

  it("owes each month's income tax, employee's NI and employer's NI, by employee and in total", () => {
    const [april] = report.months;
    expect(april.taxMonth).toBe("2025-04");
    expect(april.due).toBe(1673.2);
    expect(april.employees.find((employee) => employee.employeeID === "EMP001")).toEqual({
      employeeID: "EMP001",
      name: "Alice Johnson",
      incomeTax: 530,
      employeeNI: 200,
      employerNI: 382.5,
      class1ANI: 0,
      studentLoan: 0,
      postgraduateLoan: 0,
    });
  });

  it("finds April paid by its due day and May short by its whole PAYE at its due day", () => {
    expect(report.months.map((month) => [month.taxMonth, month.due, month.paidByDueDay, month.differenceAtDueDay])).toEqual([
      ["2025-04", 1673.2, 1673.2, 0],
      ["2025-05", 1673.2, 0, 1673.2],
    ]);
    expect(report.months[1].payments).toEqual([expect.objectContaining({ date: "2025-06-30", amount: 1673.2 })]);
    expect(report.unallocated).toBe(0);
    expect(report.payeAccount).toBe(0);
  });

  it("warns on May alone, and on nothing when May is paid by its due day", () => {
    const taxData = extractTaxDataFromBook(book, "ltd");
    const resultsOf = (someLines) => runBookChecks({ book, lines: someLines, taxData }).results;
    const onTime = resultsOf(twoMonths("2025-06-19"));
    const after = resultsOf(late);
    const warning = after.find((result) => result.id === "book-paye-paid-as-due");
    expect(warning.offenders).toEqual([{ taxMonth: "2025-05", dueDay: "2025-06-22", due: 1673.2, paidByDueDay: 0, difference: 1673.2 }]);
    expect(onTime.find((result) => result.id === "book-paye-paid-as-due").result).toBe("pass");
    const flipped = after.filter((result) => result.result !== onTime.find((other) => other.id === result.id).result).map((r) => r.id);
    expect(flipped).toEqual(["book-paye-paid-as-due"]);
  });

  it("names what a Full Payment Submission needs that the book does not hold", () => {
    const fields = {
      "National Insurance number": "nationalInsuranceNumber",
      "date of birth": "dateOfBirth",
      "address": "address",
      "gender": "gender",
      "tax code": "taxCode",
      "NI category letter": "niCategory",
      "pay frequency": "payFrequency",
    };
    const gaps = Object.keys(fields).filter((field) => book.employees.some((employee) => employee[fields[field]] === undefined));
    expect(gaps.slice(0, 4)).toEqual(["National Insurance number", "date of birth", "address", "gender"]);
    expect(report.fullPaymentSubmissionGaps).toEqual(gaps);
  });
});

describe("the whole Company example", () => {
  it("pays each judged tax month by its due day and leaves the last month, due after the year end, unjudged", () => {
    const { months } = payeByTaxMonth(book, lines);
    expect(months.filter((month) => month.judged && month.differenceAtDueDay !== 0)).toEqual([]);
    expect(months.at(-1)).toMatchObject({ taxMonth: "2026-03", judged: false, differenceAtDueDay: null });
  });
});

describe("a pay run with a student loan and an Employer Payment Summary reclaim", () => {
  // Alice's April payslip repays 50 of student loan; Bob's carries 100 of
  // statutory maternity pay, of which the tax month 1 summary reclaims 92.
  // April's payment is the PAYE credited less the reclaim: 1,673.20 + 50 - 92.
  const reclaiming = {
    ...book,
    employerPaymentSummaries: [{ taxYear: "2025-26", taxMonth: 1, statutoryPayRecovered: { smp: { reclaimed: 92 } } }],
  };
  const withLoanAndReclaim = (aprilPaid) =>
    twoMonths("2025-06-19").map((line) => {
      if (line.entryNumber === "TXN-0074") return { ...line, "diya-gl:studentLoan": 50, "diya-gl:netPay": 2720 };
      if (line.entryNumber === "TXN-0075") return { ...line, "diya-gl:statutoryMaternityPay": 100 };
      if (line.entryNumber === "TXN-0055") return { ...line, amount: aprilPaid };
      return line;
    });

  it("owes the PAYE credits less the summary's set-off, and the payment of that leaves no difference", () => {
    const [april, may] = payeByTaxMonth(reclaiming, withLoanAndReclaim(1631.2)).months;
    expect(april).toMatchObject({ taxMonth: "2025-04", setOff: 92, due: 1631.2, paidByDueDay: 1631.2, differenceAtDueDay: 0 });
    expect(april.employees.find((employee) => employee.employeeID === "EMP001").studentLoan).toBe(50);
    expect(may).toMatchObject({ taxMonth: "2025-05", setOff: 0, due: 1673.2, differenceAtDueDay: 0 });
  });

  it("still sets off the reclaim, and nothing for the Employment Allowance, when a claim to it has no allowance stated", () => {
    const { employmentAllowance: _allowance, ...nationalInsurance } = reclaiming.tax.nationalInsurance;
    const unstated = {
      ...reclaiming,
      tax: { ...reclaiming.tax, nationalInsurance },
      employerPaymentSummaries: [{ ...reclaiming.employerPaymentSummaries[0], employmentAllowance: true }],
    };
    const [april] = payeByTaxMonth(unstated, withLoanAndReclaim(1631.2)).months;
    expect(april).toMatchObject({ setOff: 92, due: 1631.2, differenceAtDueDay: 0 });
  });

  it("warns when the payment leaves out the student loan", () => {
    const taxData = extractTaxDataFromBook(book, "ltd");
    const warning = (aprilPaid) =>
      runBookChecks({ book: reclaiming, lines: withLoanAndReclaim(aprilPaid), taxData }).results.find(
        (result) => result.id === "book-paye-paid-as-due",
      );
    expect(warning(1631.2).result).toBe("pass");
    // May's payment covers April's shortfall first, so May is short by it too.
    expect(warning(1581.2).offenders).toEqual([
      { taxMonth: "2025-04", dueDay: "2025-05-22", due: 1631.2, paidByDueDay: 1581.2, difference: 50 },
      { taxMonth: "2025-05", dueDay: "2025-06-22", due: 1673.2, paidByDueDay: 1623.2, difference: 50 },
    ]);
  });
});

describe("a sole trader's payroll with an Employer Payment Summary claiming the Employment Allowance", () => {
  // Three monthly payslips, each with 154.95 of employer's NI, and an
  // allowance of 300 claimed from tax month 3 (6 June to 5 July 2026): June's
  // employer's NI is set off whole, July's in part, August's not at all.
  const soleTrader = {
    documentInfo: { periodCoveredStart: "2026-04-06", periodCoveredEnd: "2027-04-05" },
    entityInformation: { "diya-gl:product": "SelfEmployed" },
    tax: { nationalInsurance: { employmentAllowance: 300 } },
    employees: [{ employeeID: "E1", name: "Shop assistant" }],
    employerPaymentSummaries: [{ taxYear: "2026-27", taxMonth: 3, employmentAllowance: true }],
  };
  const payslip = (postingDate, entryNumber) => ({
    entryNumber,
    "sourceJournalID": "payroll",
    postingDate,
    "accountMainID": "wages-and-salaries",
    "amount": 1450,
    "diya-gl:employeeID": "E1",
    "diya-gl:grossPay": 1450,
    "diya-gl:incomeTax": 80.2,
    "diya-gl:employeeNI": 32.16,
    "diya-gl:employerNI": 154.95,
    "diya-gl:netPay": 1337.64,
  });
  const payroll = [payslip("2026-06-28", "TXN-0001"), payslip("2026-07-28", "TXN-0002"), payslip("2026-08-28", "TXN-0003")];

  it("sets the allowance against each month's employer's NI from the month of the claim until it is used", () => {
    const [june, july, august] = payeByTaxMonth(soleTrader, payroll).months;
    expect(june).toMatchObject({ taxMonth: "2026-06", setOff: 154.95, due: 112.36 });
    expect(july).toMatchObject({ taxMonth: "2026-07", setOff: 145.05, due: 122.26 });
    expect(august).toMatchObject({ taxMonth: "2026-08", setOff: 0, due: 267.31 });
  });

  it("sets nothing off when no summary claims the allowance", () => {
    const unclaimed = { ...soleTrader, employerPaymentSummaries: [{ taxYear: "2026-27", taxMonth: 3 }] };
    const [june] = payeByTaxMonth(unclaimed, payroll).months;
    expect(june).toMatchObject({ setOff: 0, due: 267.31 });
  });
});

describe("a tax month whose refunds are more than its PAYE", () => {
  // Each month of the example owes 1,673.20. refunds is what the month's first payslip gives back beyond that.
  const MONTH = 1673.2;
  function withRefunds(refunds, paid) {
    const payroll = lines.filter((line) => line.sourceJournalID === "payroll");
    const changed = payroll.map((line) => {
      const month = line.postingDate.slice(0, 7);
      const isFirst = line === payroll.find((other) => other.postingDate.startsWith(month));
      const refund = isFirst ? (refunds[month] ?? 0) : 0;
      return refund ? { ...line, "diya-gl:incomeTax": line["diya-gl:incomeTax"] - MONTH - refund } : line;
    });
    const payment = lines.find((line) => line["diya-gl:bankCode"] === "RP");
    const payments = Object.entries(paid).map(([postingDate, amount], index) => ({
      ...payment,
      entryNumber: `PAID-${index}`,
      postingDate,
      amount,
    }));
    return [...changed, ...payments];
  }
  const figures = (report) =>
    Object.fromEntries(
      report.months.map((month) => [month.taxMonth, [month.credit, month.creditUsed, month.due, month.differenceAtDueDay]]),
    );

  it("owes nothing, and the next months owe less until the credit is used", () => {
    const report = payeByTaxMonth(book, withRefunds({ "2025-04": 2000 }, { "2025-07-22": 1346.4, "2025-08-22": MONTH }));
    const months = figures(report);
    expect(months["2025-04"]).toEqual([2000, 0, 0, 0]);
    expect(months["2025-05"]).toEqual([0, MONTH, 0, 0]);
    expect(months["2025-06"]).toEqual([0, 326.8, 1346.4, 0]);
    expect(months["2025-07"]).toEqual([0, 0, MONTH, 0]);
    expect(report.creditsLeft).toEqual([]);
  });

  it("adds a second month's credit to the first's", () => {
    const report = payeByTaxMonth(book, withRefunds({ "2025-04": 100, "2025-05": 50 }, {}));
    expect(figures(report)["2025-05"].slice(0, 3)).toEqual([50, 0, 0]);
    expect(figures(report)["2025-06"].slice(0, 3)).toEqual([0, 150, 1523.2]);
  });

  it("keeps the credit that a tax year ends with out of the next tax year", () => {
    const periodEnd = { ...book, documentInfo: { ...book.documentInfo, periodCoveredEnd: "2026-06-30" } };
    const march = withRefunds({ "2026-03": 300 }, {});
    const inApril = lines
      .filter((line) => line.sourceJournalID === "payroll" && line.postingDate.startsWith("2026-03"))
      .map((line) => ({ ...line, entryNumber: `${line.entryNumber}-NEXT`, postingDate: "2026-04-30" }));
    const report = payeByTaxMonth(periodEnd, [...march, ...inApril]);
    expect(report.creditsLeft).toEqual([{ taxYear: "2025-26", amount: 300 }]);
    expect(figures(report)["2026-04"].slice(0, 3)).toEqual([0, 0, MONTH]);
  });

  it("raises no warning of its own, and a payment short of the smaller amount still does", () => {
    const taxData = extractTaxDataFromBook(book, "ltd");
    const dueDays = Object.fromEntries(
      payeByTaxMonth(book, withRefunds({ "2025-04": 2000 }, {}))
        .months.filter(({ due, judged }) => judged && due > 0)
        .map(({ dueDay, due }) => [dueDay, due]),
    );
    const warningOf = (paid) =>
      runBookChecks({ book, lines: withRefunds({ "2025-04": 2000 }, paid), taxData }).results.find(
        ({ id }) => id === "book-paye-paid-as-due",
      );
    expect(warningOf(dueDays).result).toBe("pass");
    const short = warningOf({ ...dueDays, "2026-03-22": dueDays["2026-03-22"] - 10 });
    expect(short.offenders.map(({ taxMonth, difference }) => [taxMonth, difference])).toEqual([["2026-02", 10]]);
  });
});

describe.each(["Company", "SelfEmployed"])("the statutory pay that a %s book recovers", (product) => {
  const GROSS = { "diya-gl:incomeTax": 80, "diya-gl:employeeNI": 40, "diya-gl:employerNI": 100 };
  const bookWith = (summaries, more) => ({
    documentInfo: { periodCoveredStart: "2025-04-01", periodCoveredEnd: "2026-03-31" },
    entityInformation: { "diya-gl:product": product },
    employees: [{ employeeID: "E1", name: "Ann Example" }],
    ...(summaries && { employerPaymentSummaries: summaries }),
    ...more,
  });
  const payslip = (postingDate, statutoryPay = {}) => ({
    "entryNumber": `P-${postingDate}`,
    "sourceJournalID": "payroll",
    postingDate,
    "accountMainID": "wages-and-salaries",
    "amount": 1500,
    "diya-gl:employeeID": "E1",
    "diya-gl:grossPay": 1500,
    ...GROSS,
    ...statutoryPay,
  });
  const SMP = { "diya-gl:statutoryMaternityPay": 700 };
  const setOffs = (book, payroll) => payeByTaxMonth(book, payroll).months.map(({ taxMonth, setOff }) => [taxMonth, setOff]);
  const payroll = [payslip("2025-04-30", SMP), payslip("2025-05-30", SMP), payslip("2025-06-30")];
  const summary = (taxMonth, reclaimed, more) => ({ taxYear: "2025-26", taxMonth, statutoryPayRecovered: { smp: { reclaimed } }, ...more });

  it("comes off the month of the payslip where no summary states it", () => {
    const months = [
      ["2025-04", 644],
      ["2025-05", 644],
      ["2025-06", 0],
    ];
    expect(setOffs(bookWith(), payroll)).toEqual(months);
    expect(setOffs(bookWith([{ taxYear: "2025-26", taxMonth: 1 }]), payroll)).toEqual(months);
    const [april] = payeByTaxMonth(bookWith(), payroll).months;
    expect(april).toMatchObject({ due: 0, credit: 424 });
  });

  it("comes off once, as the summary states it and in the summary's month", () => {
    expect(setOffs(bookWith([summary(1, 644), summary(2, 1288)]), payroll)).toEqual([
      ["2025-04", 644],
      ["2025-05", 644],
      ["2025-06", 0],
    ]);
    expect(setOffs(bookWith([summary(3, 1288)]), payroll)).toEqual([
      ["2025-04", 0],
      ["2025-05", 0],
      ["2025-06", 1288],
    ]);
  });

  it("comes off by the payslips after the last summary, and for a kind that no summary states", () => {
    expect(setOffs(bookWith([summary(1, 644)]), payroll)).toEqual([
      ["2025-04", 644],
      ["2025-05", 644],
      ["2025-06", 0],
    ]);
    const withPaternity = [...payroll, { ...payslip("2025-04-29", { "diya-gl:statutoryPaternityPay": 100 }) }];
    expect(setOffs(bookWith([summary(2, 1288)]), withPaternity)).toEqual([
      ["2025-04", 92],
      ["2025-05", 1288],
      ["2025-06", 0],
    ]);
  });

  it("is a small employer's share of each tax year, and nothing of sick pay", () => {
    const relief = [{ taxYear: "2025-26", taxMonth: 1, smallEmployersRelief: true }];
    const lastYear = { documentInfo: { periodCoveredStart: "2024-07-01", periodCoveredEnd: "2025-06-30" } };
    const both = [payslip("2025-03-28", SMP), payslip("2025-04-30", SMP), payslip("2025-05-30", { "diya-gl:statutorySickPay": 200 })];
    expect(setOffs(bookWith(relief, lastYear), both)).toEqual([
      ["2025-03", 721],
      ["2025-04", 759.5],
      ["2025-05", 0],
    ]);
  });

  it("is a payment in time when the person pays what the workbook asks for", () => {
    const paid = {
      "entryNumber": "B-1",
      "sourceJournalID": "bank",
      "postingDate": "2025-05-20",
      "accountMainID": "current-account",
      "amount": 131,
      "debitCreditCode": "C",
      "diya-gl:bankCode": "RP",
    };
    const part = [payslip("2025-04-30", { "diya-gl:statutoryMaternityPay": 96.74 }), paid];
    expect(payeByTaxMonth(bookWith(), part).months[0]).toMatchObject({ due: 131, paidByDueDay: 131, differenceAtDueDay: 0 });
  });
});
