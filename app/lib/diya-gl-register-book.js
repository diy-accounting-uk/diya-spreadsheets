// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// diya-gl-register-book.js — the book of a company's next accounting period,
// built from what Companies House holds: the profile, the officers, the
// statement of capital with the shareholdings, and the last filed accounts.
//
// The inputs are plain data in the shapes of Submit's register routes. The
// function reads no file except through deps.resources and calls no network,
// so one copy serves Node and a browser bundle. Each field of the book is
// copied by name from the field map below; no input object is spread, so a
// date of birth, a nationality, an occupation, a residential address or a
// shareholder's address cannot reach the book, the lines or the differences.

import { buildIxbrlSummaryBooks } from "./ixbrl-summary-book.js";
import { rollForward } from "./diya-gl-roll-forward.js";
import { loadTaxYearFilesFor } from "./diya-gl-loader.js";
import { buildNewBook } from "./diya-gl-new-book.js";
import { loadTaxDataForBook, isTwelveWholeMonths } from "./product-workbook.js";
import { nodeResourceLoader } from "./app-resources.js";
import { validateBook, validateLines } from "./diya-gl-schema.js";
import { InvalidDiyaGlBookError } from "./diya-gl-interchange.js";

// The rows of the workbook's Directors&Secretary sheet and of its register of members.
const MAX_OFFICERS = 7;
const MAX_MEMBERS = 17;

// A capital difference under this many pounds is rounding in the filed figures.
const CAPITAL_TOLERANCE = 0.5;

const COMPANY_NUMBER = /^([0-9]{8}|[A-Z]{2}[0-9]{6})$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const DIRECTOR_ROLES = new Set(["director", "corporate-director"]);
const SECRETARY_ROLES = new Set(["secretary", "corporate-secretary"]);
const CORPORATE_ROLES = new Set(["corporate-director", "corporate-secretary"]);

// The code of each difference between the register and the book. A book that rolls forward filed
// accounts also has the codes of ACCOUNTS_DIFFERENCE_CODES.
export const REGISTER_DIFFERENCE_CODES = [
  "capital",
  "capital-currency",
  "first-period",
  "holding-left-out",
  "no-figures",
  "no-members",
  "officers-left-out",
  "period",
  "periods-between",
  "share-classes",
  "shareholders-date",
  "shareholdings-total",
];

// The code of each refusal to build the book.
export const REGISTER_ERROR_CODES = [
  "accounts-of-other-company",
  "accounts-period-end",
  "company-name-missing",
  "company-number-format",
  "company-number-missing",
  "period-end-before-register",
  "period-end-format",
  "period-end-missing",
  "period-reversed",
  "period-start-missing",
  "profile-missing",
  "tax-rates-not-loaded",
  "tax-year-missing",
];

/**
 * A refusal to build the book, naming the input at fault. A page makes its
 * sentence from the code and the values.
 */
export class RegisterBookError extends Error {
  /**
   * @param {"profile"|"period"|"periodEnd"|"lastAccounts"|"taxYear"} field
   * @param {string} code - one of REGISTER_ERROR_CODES
   * @param {Object} values - the values that the sentence names: dates as YYYY-MM-DD and company numbers
   * @param {string} message
   */
  constructor(field, code, values, message) {
    super(message);
    this.name = "RegisterBookError";
    this.field = field;
    this.code = code;
    this.values = values;
  }
}

const money = (value) => Math.round(value * 100) / 100;
const present = (value) => typeof value === "string" && value.trim() !== "";
const isDay = (value) => typeof value === "string" && ISO_DAY.test(value);

function addDays(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const sameNumber = (left, right) => {
  const plain = (value) =>
    String(value ?? "")
      .trim()
      .toUpperCase()
      .replace(/^0+(?=\d)/, "");
  return plain(left) === plain(right);
};

const sameName = (left, right) => left.toLowerCase().replace(/\s+/g, "") === right.toLowerCase().replace(/\s+/g, "");

// ============================================================================
// The period
// ============================================================================

const isMonthEnd = (day) => addDays(day, 1).endsWith("-01");

// The first day of the twelve months that end on a day. Twelve months before the
// last day of a month is the last day of that month, in a leap year and out of one.
function startOfYearTo(end) {
  const [year, month, date] = end.split("-").map(Number);
  const lastOfMonth = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  const sameDay = isMonthEnd(end) ? lastOfMonth : Math.min(date, lastOfMonth);
  return addDays(new Date(Date.UTC(year - 1, month - 1, sameDay)).toISOString().slice(0, 10), 1);
}

// The period of the book, and the register's next period, which the book's is unless the chosen year end is later.
function periodOf(profile, periodEnd) {
  const nextStart =
    profile.accountsNextPeriodStart ||
    (profile.accountsLastPeriodEnd ? addDays(profile.accountsLastPeriodEnd, 1) : undefined) ||
    profile.dateOfCreation;
  const nextEnd = profile.accountsNextPeriodEnd;
  const end = periodEnd || nextEnd;
  if (periodEnd && !isDay(periodEnd))
    throw new RegisterBookError("periodEnd", "period-end-format", { periodEnd }, `The period end ${periodEnd} is not a YYYY-MM-DD date.`);
  if (!isDay(nextStart))
    throw new RegisterBookError("period", "period-start-missing", {}, "The register gives no start for the next accounting period.");
  if (!isDay(end))
    throw new RegisterBookError("period", "period-end-missing", {}, "The register gives no end for the next accounting period.");
  if (periodEnd && isDay(nextEnd) && periodEnd < nextEnd) {
    throw new RegisterBookError(
      "periodEnd",
      "period-end-before-register",
      { periodEnd, nextEnd },
      `The period end ${periodEnd} is before the register's next period end ${nextEnd}.`,
    );
  }
  const registerEnd = isDay(nextEnd) ? nextEnd : end;
  if (nextStart > registerEnd) {
    throw new RegisterBookError(
      "period",
      "period-reversed",
      { start: nextStart, end: registerEnd },
      `The period starts ${nextStart}, after its end ${registerEnd}.`,
    );
  }
  const isLater = end > registerEnd;
  return { start: isLater ? startOfYearTo(end) : nextStart, end, nextStart, nextEnd, isLater };
}

// Whether a resource loader's error says that there is no such file: Node's code, or the status of the site's
// answer. The site's store answers 403 for a file that it does not have.
const isMissingFile = (error) => error.code === "ENOENT" || error.status === 403 || error.status === 404;

async function rateDataFor(period, resources) {
  const probe = {
    documentInfo: { periodCoveredStart: period.start, periodCoveredEnd: period.end },
    entityInformation: { "diya-gl:product": "Company" },
  };
  try {
    return await loadTaxDataForBook(probe, { resources });
  } catch (cause) {
    if (!isMissingFile(cause)) {
      throw new RegisterBookError(
        "taxYear",
        "tax-rates-not-loaded",
        { end: period.end },
        `The rate data for the year ending ${period.end} did not load (${cause.message}). Try again.`,
      );
    }
    throw new RegisterBookError(
      "taxYear",
      "tax-year-missing",
      { end: period.end },
      `diya-gl has no rate data for the year ending ${period.end} (${cause.message}).`,
    );
  }
}

// ============================================================================
// The people
// ============================================================================

// "SURNAME, Forenames" becomes "Forenames SURNAME"; a company's name stays as filed.
function personName(name, role) {
  const text = String(name ?? "").trim();
  if (CORPORATE_ROLES.has(role)) return text;
  const comma = text.indexOf(",");
  if (comma < 0) return text;
  const surname = text.slice(0, comma).trim();
  const forenames = text.slice(comma + 1).trim();
  return forenames ? `${forenames} ${surname}` : surname;
}

function directorsOf(officers, periodStart, differences) {
  const held = [];
  const leftOut = [];
  for (const officer of officers) {
    const role = String(officer?.officerRole ?? "");
    const resigned = officer?.resignedOn;
    const named = personName(officer?.name, role);
    if (!DIRECTOR_ROLES.has(role) && !SECRETARY_ROLES.has(role)) {
      leftOut.push({ name: named, role, reason: "role" });
      continue;
    }
    if (resigned && resigned < periodStart) continue;
    if (held.length >= MAX_OFFICERS) {
      leftOut.push({ name: named, role, reason: "places" });
      continue;
    }
    const entry = { name: named, role: DIRECTOR_ROLES.has(role) ? "Director" : "Company Secretary" };
    if (officer.appointedOn) entry.appointed = officer.appointedOn;
    if (resigned) entry.resigned = resigned;
    held.push(entry);
  }
  if (leftOut.length > 0) {
    differences.push({
      code: "officers-left-out",
      values: { officers: leftOut, places: MAX_OFFICERS },
    });
  }
  return held;
}

// ============================================================================
// The members
// ============================================================================

const classKey = (name) =>
  String(name ?? "")
    .trim()
    .toLowerCase();

function holderName(holding) {
  const names = (holding.shareholders ?? [])
    .map((holder) =>
      present(holder?.amalgamatedName)
        ? holder.amalgamatedName.trim()
        : [holder?.forename, holder?.surname]
            .filter(present)
            .map((part) => part.trim())
            .join(" "),
    )
    .filter((name) => name !== "");
  return names.join(" and ");
}

function wholeNumber(value) {
  const text = String(value ?? "").trim();
  return /^\d+$/.test(text) ? Number(text) : undefined;
}

// The classes the statement of capital states, each with its nominal value per share.
function classesOf(capital) {
  return (capital.shares ?? []).map((share) => {
    const numShares = Number(share.numShares);
    const aggregate = Number(share.aggregateNominalValue);
    const valid = numShares > 0 && Number.isFinite(aggregate);
    return {
      key: classKey(share.shareClass),
      name: share.shareClass,
      numShares,
      aggregate,
      nominalValue: valid ? Math.round((aggregate / numShares) * 1e6) / 1e6 : undefined,
    };
  });
}

// One nominal value for every class: every holding. Different nominal values:
// the class with the largest total nominal value, because the book states
// one nominal value.
function carriedClassKeys(classes) {
  const priced = classes.filter((entry) => entry.nominalValue !== undefined);
  if (priced.length === 0) return new Set();
  if (priced.every((entry) => entry.nominalValue === priced[0].nominalValue)) return new Set(priced.map((entry) => entry.key));
  const largest = priced.reduce((best, entry) => (entry.aggregate > best.aggregate ? entry : best));
  return new Set([largest.key]);
}

function membersOf(capital, shareholdings, capitalDate, differences) {
  const classes = classesOf(capital);
  const carried = carriedClassKeys(classes);
  const byKey = new Map(classes.map((entry) => [entry.key, entry]));
  const leftOut = [];
  const members = [];
  const leaveOut = (holding, name, reason) =>
    leftOut.push({
      code: "holding-left-out",
      values: {
        shareClass: holding.shareClass ?? null,
        holder: name || null,
        shares: holding.numberHeld ?? null,
        reason,
        places: MAX_MEMBERS,
      },
    });

  for (const holding of shareholdings) {
    const name = holderName(holding);
    const entry = byKey.get(classKey(holding.shareClass));
    const shares = wholeNumber(holding.numberHeld);
    if (!entry || entry.nominalValue === undefined || !carried.has(entry.key)) {
      leaveOut(holding, name, "class");
    } else if (shares === undefined) {
      leaveOut(holding, name, "not-whole");
    } else if (name === "") {
      leaveOut(holding, name, "no-holder");
    } else if (members.length >= MAX_MEMBERS) {
      leaveOut(holding, name, "places");
    } else {
      members.push({ memberID: `M${members.length + 1}`, name, shares, nominalValue: entry.nominalValue });
    }
  }
  differences.push(...leftOut);

  if (classes.length > 1 || new Set(shareholdings.map((holding) => classKey(holding.shareClass))).size > 1) {
    differences.push({
      code: "share-classes",
      values: { count: Math.max(classes.length, 2), carried: carried.size === classes.length ? "every-class" : "largest-class" },
    });
  }
  for (const entry of classes) {
    const total = shareholdings
      .filter((holding) => classKey(holding.shareClass) === entry.key)
      .reduce((sum, holding) => sum + (wholeNumber(holding.numberHeld) ?? 0), 0);
    if (total !== entry.numShares) {
      differences.push({
        code: "shareholdings-total",
        values: { shareClass: entry.name, held: total, stated: entry.numShares },
      });
    }
  }
  differences.push({
    code: "shareholders-date",
    values: { date: capitalDate || null },
  });
  return members;
}

// ============================================================================
// The book
// ============================================================================

function checkProfile(profile) {
  if (!profile || typeof profile !== "object")
    throw new RegisterBookError("profile", "profile-missing", {}, "A company profile is required.");
  if (!present(profile.companyNumber))
    throw new RegisterBookError("profile", "company-number-missing", {}, "The profile has no company number.");
  if (!COMPANY_NUMBER.test(profile.companyNumber)) {
    throw new RegisterBookError(
      "profile",
      "company-number-format",
      { companyNumber: profile.companyNumber },
      `The company number ${profile.companyNumber} is not eight digits or two letters and six digits.`,
    );
  }
  if (!present(profile.companyName)) throw new RegisterBookError("profile", "company-name-missing", {}, "The profile has no company name.");
}

function checkLastAccounts(lastAccounts, profile, start) {
  if (!lastAccounts) return;
  if (!sameNumber(lastAccounts.company?.number, profile.companyNumber)) {
    throw new RegisterBookError(
      "lastAccounts",
      "accounts-of-other-company",
      { filedNumber: lastAccounts.company?.number, companyNumber: profile.companyNumber },
      `The filed accounts are for company ${lastAccounts.company?.number}, not ${profile.companyNumber}.`,
    );
  }
  const expectedEnd = addDays(start, -1);
  if (lastAccounts.period?.end !== expectedEnd) {
    throw new RegisterBookError(
      "lastAccounts",
      "accounts-period-end",
      { filedEnd: lastAccounts.period?.end, start, expectedEnd },
      `The filed accounts end ${lastAccounts.period?.end}; the next period starts ${start}, so they must end ${expectedEnd}.`,
    );
  }
}

function writeCompany(book, profile) {
  const entity = book.entityInformation;
  entity.organizationIdentifier = profile.companyName.trim();
  entity["diya-gl:companyNumber"] = profile.companyNumber;
  const office = profile.registeredOffice;
  if (office) {
    const line = [office.addressLine1, office.addressLine2, office.addressLine3]
      .filter(present)
      .map((part) => part.trim())
      .join(", ");
    if (line) entity.organizationAddressLine = line;
    if (present(office.cityOrTown)) entity.organizationTown = office.cityOrTown.trim();
    if (present(office.postalCode)) entity.organizationPostcode = office.postalCode.trim();
  }
}

function writePeople(book, directors, members) {
  if (directors) {
    if (directors.length > 0) book.directors = directors;
    else delete book.directors;
  }
  if (members.length > 0) {
    book.members = members;
    for (const director of book.directors ?? []) {
      const held = members.filter((member) => sameName(member.name, director.name));
      if (held.length > 0) director.shares = held.reduce((sum, member) => sum + member.shares, 0);
    }
  }
  const first = (book.directors ?? []).find((director) => director.role === "Director");
  if (first) book.entityInformation["diya-gl:companiesHouseName"] = first.name;
  else delete book.entityInformation["diya-gl:companiesHouseName"];
}

// The previous year a book started from the register states: the filed
// accounts' average number of employees, and their profit and loss account
// when the filing carries one. A filing that leaves the profit and loss out
// leaves the person to enter it.
function previousYearFromFiling(book, lastAccounts) {
  const priorYear = book["diya-gl:priorYear"];
  if (!priorYear) return;
  if (lastAccounts.profitAndLoss) priorYear.source = "filed";
  else {
    priorYear.source = "entered";
    delete priorYear.profitAndLoss;
  }
  const employees = Number(lastAccounts.averageEmployees);
  if (lastAccounts.averageEmployees !== null && lastAccounts.averageEmployees !== undefined && Number.isFinite(employees)) {
    priorYear.averageEmployees = employees;
  } else delete priorYear.averageEmployees;
}

// A rolled book moved to a later year. Its balances stay those of the filed
// accounts, and it states no previous year, because that one is not filed.
function moveToLaterYear(book, lines, period) {
  const rolledStart = book.documentInfo.periodCoveredStart;
  book.documentInfo.periodCoveredStart = period.start;
  delete book["diya-gl:priorYear"];
  return lines.map((line) => (line.postingDate === rolledStart ? { ...line, postingDate: period.start } : line));
}

/**
 * The book of a company's next accounting period from the register's data, or of
 * the twelve months to a later year end. A later year opens on the balances of
 * the last filed accounts.
 *
 * @param {Object} input
 * @param {Object} input.profile - the company profile: companyNumber, companyName, dateOfCreation, registeredOffice, accountsNextPeriodStart, accountsNextPeriodEnd, accountsLastPeriodEnd
 * @param {Object[]} [input.officers] - the officers: name, officerRole, appointedOn, resignedOn
 * @param {Object} [input.capital] - the statement of capital: shareCurrency, totalAggregateNominalValue, shares[]
 * @param {Object[]} [input.shareholdings] - the holdings: shareClass, numberHeld, shareholders[]
 * @param {string} [input.capitalDate] - the date the shareholdings are stated as at, YYYY-MM-DD
 * @param {Object} [input.lastAccounts] - mapIxbrlAccounts' result for the last filed set
 * @param {string} [input.periodEnd] - the year end the reader chose, on or after the register's next period end
 * @param {Object} [deps]
 * @param {Object} [deps.resources] - resource loader for the rate data; defaults to reading app/
 * @returns {Promise<{book: Object, lines: Array, differences: Array<{code: string, values: Object}>}>}
 * @throws {RegisterBookError}
 */
export async function buildBookFromRegister(
  { profile, officers = [], capital, shareholdings, capitalDate, lastAccounts, periodEnd } = {},
  deps = {},
) {
  checkProfile(profile);
  const period = periodOf(profile, periodEnd);
  checkLastAccounts(lastAccounts, profile, period.nextStart);
  const resources = deps.resources ?? nodeResourceLoader();
  const rateData = await rateDataFor(period, resources);
  const differences = [];

  let book;
  let lines;
  if (lastAccounts) {
    const summary = await buildIxbrlSummaryBooks(lastAccounts, { resources });
    differences.push(...summary.differences);
    const yearFiles = await loadTaxYearFilesFor(summary.book, "ltd", resources);
    ({ book, lines } = rollForward(summary.book, summary.lines, rateData, { yearFiles, isFiled: true }));
    book.documentInfo.periodCoveredEnd = period.end;
    if (period.isLater) lines = moveToLaterYear(book, lines, period);
    else previousYearFromFiling(book, lastAccounts);
  } else {
    book = buildNewBook({ product: "ltd", businessName: profile.companyName, yearEnd: period.end, vatRegistered: false }, rateData);
    book.documentInfo.periodCoveredStart = period.start;
    lines = [];
    if (profile.accountsLastPeriodEnd && !period.isLater) {
      differences.push({
        code: "no-figures",
        values: { date: profile.accountsLastPeriodEnd },
      });
    }
  }
  if (period.isLater) {
    differences.push({
      code: "periods-between",
      values: {
        end: period.end,
        nextEnd: period.nextEnd,
        from: period.nextStart,
        to: addDays(period.start, -1),
        accountsEnd: lastAccounts ? lastAccounts.period.end : null,
      },
    });
  }

  const gbp = !capital || capital.shareCurrency === undefined || capital.shareCurrency === "GBP";
  const issued = capital && gbp ? Number(capital.totalAggregateNominalValue) : undefined;
  if (!lastAccounts && !profile.accountsLastPeriodEnd) {
    differences.push({
      code: "first-period",
      values: { issued: Number.isFinite(issued) ? money(issued) : null },
    });
  }
  if (!isTwelveWholeMonths(period.start, period.end)) {
    differences.push({
      code: "period",
      values: { start: period.start, end: period.end },
    });
  }

  if (capital && !gbp) {
    differences.push({
      code: "capital-currency",
      values: { currency: capital.shareCurrency },
    });
  }
  const filedCapital = lastAccounts?.balanceSheet?.currentYear?.calledUpShareCapital;
  if (Number.isFinite(issued) && Number.isFinite(filedCapital) && Math.abs(issued - filedCapital) > CAPITAL_TOLERANCE) {
    differences.push({
      code: "capital",
      values: { filed: money(filedCapital), stated: money(issued) },
    });
  }

  // Only a book of twelve whole months has a spreadsheet package, where the register is typed.
  const hasPackage = isTwelveWholeMonths(period.start, period.end);
  let members = [];
  const holdings = Array.isArray(shareholdings) ? shareholdings : [];
  if (holdings.length > 0 && capital && gbp) members = membersOf(capital, holdings, capitalDate, differences);
  else if (holdings.length > 0 && !capital) {
    differences.push({
      code: "no-members",
      values: { reason: "no-capital", hasPackage },
    });
  } else if (holdings.length === 0) {
    differences.push({
      code: "no-members",
      values: { reason: "not-looked-up", hasPackage },
    });
  }

  const officerList = Array.isArray(officers) ? officers : [];
  const directors = officerList.length > 0 ? directorsOf(officerList, period.start, differences) : undefined;
  writeCompany(book, profile);
  writePeople(book, directors, members);

  const bookErrors = validateBook(book);
  const lineErrors = validateLines(lines, book);
  const errors = [...(bookErrors.valid ? [] : bookErrors.errors), ...(lineErrors.valid ? [] : lineErrors.errors)];
  if (errors.length > 0) throw new InvalidDiyaGlBookError(errors);
  return { book, lines, differences };
}
