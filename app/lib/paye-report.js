// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// paye-report.js — the PAYE a book's payroll owes HMRC, tax month by tax
// month, against the payments the bank lines make to HMRC PAYE.
//
// A tax month runs from the 6th of one month to the 5th of the next, and its
// PAYE is due by the 22nd of the month it ends in, the day an electronic
// payment reaches HMRC. What a month owes is what its payroll lines credit
// to PAYE (income tax, both NI figures, Class 1A, student and postgraduate
// loans), less the statutory pay that the employer recovers, the Employment
// Allowance used and, on a Company book, the CIS deductions suffered. A month whose refunds and set-offs
// are more than that owes nothing, and the excess is a credit against the next
// months of the same tax year, which the employer pays less for. What is left
// when the tax year ends stays out of the next year's months: the employer
// claims it from HMRC, which decides where it goes
// (https://www.gov.uk/payroll-errors/correcting-payments-to-hmrc and
// https://www.gov.uk/guidance/claim-for-a-refund-if-youve-paid-hmrc-too-much-on-your-paye-bill).
// A payment coded RP pays the oldest tax month still owing, so a month is paid
// in time when the payments allocated to it by its due day cover what it
// owes. A month whose due day falls after the book's last day is not yet
// judged.

import { accountOfLongCode } from "./account-codes.js";
import { trialBalance } from "./book-queries.js";
import { employerPaymentSummaryPostings } from "./posting-rules.js";
import { isPosted } from "./posting-status.js";
import { RECOVERED_STATUTORY_PAY } from "./scenario-extractor.js";
import { statutoryPayReclaim } from "./payroll-year.js";
import { taxMonthDays, taxPeriodOf } from "./tax-calendar.js";
import { refuseFiguresOfUnknownNeeds } from "./book-needs.js";

const PAYE_ACCOUNT = accountOfLongCode("ltd", "paye-and-ni-liability");
const STATUTORY_PAY_ACCOUNT = "statutory-pay-recovered";
const PAYE_BANK_CODE = "RP";
const DUE_DAY = 22;
const COMPANY_PRODUCT = "Company";
// What a payroll line credits to PAYE, in the order a month lists it.
const PAYE_FIELDS = ["incomeTax", "employeeNI", "employerNI", "class1ANI", "studentLoan", "postgraduateLoan"];

// What a Full Payment Submission sends for each employee that the book holds
// in the employees register, a gap while any employee leaves it unstated.
// Year-to-date figures come from the year's payroll lines.
const IN_THE_REGISTER = [
  ["National Insurance number", "nationalInsuranceNumber"],
  ["date of birth", "dateOfBirth"],
  ["address", "address"],
  ["gender", "gender"],
  ["tax code", "taxCode"],
  ["NI category letter", "niCategory"],
  ["pay frequency", "payFrequency"],
];

const pence = (pounds) => Math.round(pounds * 100);
const pounds = (amount) => amount / 100;
const APRIL = 4;

// The tax year a tax month is in, such as 2025-26 for 2025-04 to 2026-03.
function taxYearOf(taxMonth) {
  const [year, month] = taxMonth.split("-").map(Number);
  const first = month >= APRIL ? year : year - 1;
  return `${first}-${String(first + 1).slice(2)}`;
}

const isoDay = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));

/**
 * The tax month a day falls in, named by the first day of the month it
 * starts in ("2025-04" runs from 6 April to 5 May).
 * @param {string} day - YYYY-MM-DD
 * @returns {string} YYYY-MM
 */
export function taxMonthOf(day) {
  const [year, month, date] = isoDay(day).split("-").map(Number);
  const start = date >= 6 ? new Date(Date.UTC(year, month - 1, 1)) : new Date(Date.UTC(year, month - 2, 1));
  return start.toISOString().slice(0, 7);
}

/**
 * The day a tax month's PAYE is due: the 22nd of the month it ends in.
 * @param {string} taxMonth - YYYY-MM
 * @returns {string} YYYY-MM-DD
 */
export function payeDueDay(taxMonth) {
  const [year, month] = taxMonth.split("-").map(Number);
  return new Date(Date.UTC(year, month, DUE_DAY)).toISOString().slice(0, 10);
}

function employeeNameOf(book, line) {
  const employee = (book.employees || []).find((entry) => entry.employeeID === line["diya-gl:employeeID"]);
  return employee?.name ?? line.detailComment ?? line["diya-gl:employeeID"];
}

function fullPaymentSubmissionGaps(book) {
  const employees = book.employees || [];
  const unstated = IN_THE_REGISTER.filter(([, key]) => employees.length === 0 || employees.some((employee) => employee[key] === undefined));
  return unstated.map(([field]) => field);
}

// The book as its Employer Payment Summaries can be posted: a claim to the
// Employment Allowance with no allowance stated sets nothing off, so the
// report still runs and book-payroll-eps-matches names the gap.
function withStatedAllowance(book) {
  if (typeof book.tax?.nationalInsurance?.employmentAllowance === "number") return book;
  const summaries = (book.employerPaymentSummaries || []).map(({ employmentAllowance, ...summary }) => summary);
  return { ...book, employerPaymentSummaries: summaries };
}

// A sole trader who employs claims the Employment Allowance on an Employer
// Payment Summary as a company does. The book keeps no PAYE account for the
// claim to post to, so the allowance is set against each tax month's
// employer NI from the month of the claim until it is used up. Amounts are in
// pence, keyed by the tax month's name.
function allowanceUsedByTaxMonth(book, months) {
  const allowance = book.tax?.nationalInsurance?.employmentAllowance;
  if (typeof allowance !== "number") return [];
  const used = [];
  for (const [taxYear, ordered] of summariesByTaxYear(book)) {
    const claim = ordered.find((summary) => summary.employmentAllowance === true);
    if (!claim) continue;
    let remaining = pence(allowance - (ordered[0].employmentAllowanceUsedBroughtForward || 0));
    for (let taxMonth = claim.taxMonth; taxMonth <= 12 && remaining > 0; taxMonth++) {
      const key = taxMonthOf(taxMonthDays(taxYear, taxMonth).first);
      const month = months.get(key);
      if (!month) continue;
      const employerNI = [...month.employees.values()].reduce((total, employee) => total + employee.employerNI, 0);
      const setOff = Math.min(employerNI, remaining);
      remaining -= setOff;
      used.push([key, setOff]);
    }
  }
  return used;
}

const summariesByTaxYear = (book) => {
  const byTaxYear = new Map();
  for (const summary of book.employerPaymentSummaries || []) {
    byTaxYear.set(summary.taxYear, [...(byTaxYear.get(summary.taxYear) || []), summary]);
  }
  for (const summaries of byTaxYear.values()) summaries.sort((a, b) => a.taxMonth - b.taxMonth);
  return byTaxYear;
};

// The statutory pay that each tax month recovers from HMRC. A kind that the
// tax year's summaries state is recovered as they state it, in the month of
// each summary, and their figures are the year's to date. A kind that they do
// not state, and the pay of the months after the last one, are recovered in
// the month of the payslip. Amounts are in pence, keyed by the tax month's name.
function recoveredByTaxMonth(book, posted) {
  const byTaxYear = summariesByTaxYear(book);
  const isSmallEmployer = (taxYear) =>
    (byTaxYear.get(taxYear) ?? book.employerPaymentSummaries ?? []).some((summary) => summary.smallEmployersRelief === true);
  const first = isoDay(book.documentInfo?.periodCoveredStart);
  const last = isoDay(book.documentInfo?.periodCoveredEnd);
  const recovered = [];
  for (const [field, kind] of RECOVERED_STATUTORY_PAY) {
    const statedTo = new Map();
    for (const [taxYear, summaries] of byTaxYear) {
      if (!summaries.some((summary) => summary.statutoryPayRecovered?.[kind])) continue;
      let before = 0;
      for (const { taxMonth, statutoryPayRecovered } of summaries) {
        const { reclaimed = 0, compensation = 0 } = statutoryPayRecovered?.[kind] ?? {};
        const toDate = pence(reclaimed) + pence(compensation);
        const opens = taxMonthDays(taxYear, taxMonth).first;
        if (opens >= first && opens <= last) recovered.push([taxMonthOf(opens), toDate - before]);
        before = toDate;
      }
      statedTo.set(taxYear, summaries.at(-1).taxMonth);
    }
    const paidToDate = new Map();
    const paying = posted.filter((line) => line.sourceJournalID === "payroll" && line[field]);
    for (const line of paying.sort((a, b) => isoDay(a.postingDate).localeCompare(isoDay(b.postingDate)))) {
      const { taxYear, taxMonth } = taxPeriodOf(line.postingDate);
      if (taxMonth <= (statedTo.get(taxYear) ?? 0)) continue;
      const backFor = (paid) => {
        const { reclaimed, compensation = 0 } = statutoryPayReclaim(pounds(paid), taxYear, isSmallEmployer(taxYear));
        return pence(reclaimed) + pence(compensation);
      };
      const before = paidToDate.get(taxYear) ?? 0;
      const toDate = before + pence(line[field]);
      paidToDate.set(taxYear, toDate);
      recovered.push([taxMonthOf(line.postingDate), backFor(toDate) - backFor(before)]);
    }
  }
  return recovered;
}

// Takes each month's excess of refunds and set-offs off the next months of its
// tax year. Returns the credit that each tax year ends with.
function carryCredits(ordered) {
  const left = new Map();
  for (const month of ordered) {
    const taxYear = taxYearOf(month.taxMonth);
    const carried = left.get(taxYear) ?? 0;
    month.credit = Math.max(0, -month.due);
    month.due = Math.max(0, month.due);
    month.creditUsed = Math.min(carried, month.due);
    month.due -= month.creditUsed;
    left.set(taxYear, carried - month.creditUsed + month.credit);
  }
  return [...left].filter(([, amount]) => amount > 0).map(([taxYear, amount]) => ({ taxYear, amount: pounds(amount) }));
}

/**
 * The PAYE a book's payroll lines owe for each tax month, by employee and in
 * total, and the payments coded to HMRC PAYE allocated oldest month first.
 * Figures are in pounds.
 * @param {Object} book
 * @param {Array} lines
 * @returns {{months: Array, creditsLeft: Array<{taxYear: string, amount: number}>, payments: Array, unallocated: number}}
 *   a month's due is what it owes after creditUsed, the credit of earlier months; credit is its own excess. creditsLeft
 *   is what each tax year of the book ends with, as far as the book goes
 */
export function payeByTaxMonth(book, lines) {
  refuseFiguresOfUnknownNeeds(book);
  const posted = lines.filter(isPosted);
  const months = new Map();
  const monthOf = (taxMonth) => {
    if (!months.has(taxMonth)) {
      months.set(taxMonth, {
        taxMonth,
        dueDay: payeDueDay(taxMonth),
        employees: new Map(),
        setOff: 0,
        due: 0,
        paid: 0,
        paidByDueDay: 0,
        payments: [],
      });
    }
    return months.get(taxMonth);
  };

  for (const line of posted.filter((entry) => entry.sourceJournalID === "payroll")) {
    const month = monthOf(taxMonthOf(line.postingDate));
    const id = line["diya-gl:employeeID"] ?? employeeNameOf(book, line);
    const employee = month.employees.get(id) ?? {
      employeeID: id,
      name: employeeNameOf(book, line),
      incomeTax: 0,
      employeeNI: 0,
      employerNI: 0,
      class1ANI: 0,
      studentLoan: 0,
      postgraduateLoan: 0,
    };
    for (const field of PAYE_FIELDS) employee[field] += pence(line[`diya-gl:${field}`] || 0);
    month.employees.set(id, employee);
  }
  if (book.entityInformation?.["diya-gl:product"] === COMPANY_PRODUCT) {
    for (const entry of employerPaymentSummaryPostings(withStatedAllowance(book), lines)) {
      if (entry.postings.some((posting) => posting.account === STATUTORY_PAY_ACCOUNT)) continue;
      const toPaye = entry.postings
        .filter((posting) => posting.account === PAYE_ACCOUNT)
        .reduce((total, posting) => total + posting.debit - posting.credit, 0);
      monthOf(taxMonthOf(entry.date)).setOff += pence(toPaye);
    }
  } else {
    for (const [taxMonth, used] of allowanceUsedByTaxMonth(book, months)) months.get(taxMonth).setOff += used;
  }
  for (const [taxMonth, recovered] of recoveredByTaxMonth(book, posted)) monthOf(taxMonth).setOff += recovered;
  for (const month of months.values()) {
    for (const employee of month.employees.values()) {
      for (const field of PAYE_FIELDS) month.due += employee[field];
    }
    month.due -= month.setOff;
  }

  const ordered = [...months.values()].sort((a, b) => (a.taxMonth < b.taxMonth ? -1 : 1));
  const creditsLeft = carryCredits(ordered);
  const payments = posted
    .filter((line) => line.sourceJournalID === "bank" && line["diya-gl:bankCode"] === PAYE_BANK_CODE)
    .map((line) => ({
      entryNumber: line.entryNumber,
      date: isoDay(line.postingDate),
      amount: pence(line.debitCreditCode === "D" ? -line.amount : line.amount),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let unallocated = 0;
  for (const payment of payments) {
    let left = payment.amount;
    for (const month of ordered) {
      if (left <= 0) break;
      const owing = month.due - month.paid;
      if (owing <= 0) continue;
      const share = Math.min(owing, left);
      month.paid += share;
      if (payment.date <= month.dueDay) month.paidByDueDay += share;
      month.payments.push({ entryNumber: payment.entryNumber, date: payment.date, amount: pounds(share) });
      left -= share;
    }
    unallocated += left;
  }

  const periodEnd = book.documentInfo?.periodCoveredEnd;
  const lastDay = periodEnd === undefined ? "" : isoDay(periodEnd);

  return {
    months: ordered.map((month) => {
      const judged = month.dueDay <= lastDay;
      return {
        taxMonth: month.taxMonth,
        dueDay: month.dueDay,
        employees: [...month.employees.values()].map((employee) => ({
          employeeID: employee.employeeID,
          name: employee.name,
          incomeTax: pounds(employee.incomeTax),
          employeeNI: pounds(employee.employeeNI),
          employerNI: pounds(employee.employerNI),
          class1ANI: pounds(employee.class1ANI),
          studentLoan: pounds(employee.studentLoan),
          postgraduateLoan: pounds(employee.postgraduateLoan),
        })),
        setOff: pounds(month.setOff),
        creditUsed: pounds(month.creditUsed),
        credit: pounds(month.credit),
        due: pounds(month.due),
        paid: pounds(month.paid),
        paidByDueDay: pounds(month.paidByDueDay),
        payments: month.payments,
        judged,
        differenceAtDueDay: judged ? pounds(month.due - month.paidByDueDay) : null,
      };
    }),
    creditsLeft,
    payments: payments.map((payment) => ({ ...payment, amount: pounds(payment.amount) })),
    unallocated: pounds(unallocated),
  };
}

/**
 * payeByTaxMonth, with the PAYE account's balance at the end of the year
 * (a Company book, from the trial balance the lines build) and what a Full
 * Payment Submission needs that the book does not hold.
 * @param {Object} book
 * @param {Array} lines
 * @returns {Object} payeByTaxMonth's result, and payeAccount and fullPaymentSubmissionGaps
 */
export function payeReport(book, lines) {
  refuseFiguresOfUnknownNeeds(book);
  const isCompany = book.entityInformation?.["diya-gl:product"] === COMPANY_PRODUCT;
  const payeRow = isCompany ? trialBalance(book, lines).accounts.find((row) => row.account === PAYE_ACCOUNT) : undefined;
  return {
    ...payeByTaxMonth(book, lines),
    payeAccount: isCompany ? (payeRow ? payeRow.credit - payeRow.debit : 0) : null,
    fullPaymentSubmissionGaps: fullPaymentSubmissionGaps(book),
  };
}
