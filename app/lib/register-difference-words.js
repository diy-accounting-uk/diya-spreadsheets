// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// register-difference-words.js — the English sentence of each difference that
// buildBookFromRegister gives as a code with values, for a caller that answers
// a person in English. The two sites make their own, in the reader's language;
// web/unit-tests/generate-package.test.js holds the two equal.

import { dateInWords } from "./workbook-layouts.js";

// The pence show where there are some, and a minus sign stands before the pound sign.
function pounds(amount) {
  const digits = Math.round(amount * 100) % 100 === 0 ? 0 : 2;
  const figure = Math.abs(amount).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${Math.round(amount * 100) < 0 ? "-" : ""}£${figure}`;
}

const FILED_YEARS = { "current-year": "Current year", "prior-year": "Prior year" };

// The roles that Companies House gives an officer.
export const OFFICER_ROLE_WORDS = {
  "cic-manager": "community interest company manager",
  "corporate-director": "corporate director",
  "corporate-llp-designated-member": "corporate designated member of a limited liability partnership",
  "corporate-llp-member": "corporate member of a limited liability partnership",
  "corporate-manager-of-an-eeig": "corporate manager of a European Economic Interest Grouping",
  "corporate-managing-officer": "corporate managing officer",
  "corporate-member-of-a-management-organ": "corporate member of a management organ",
  "corporate-member-of-a-supervisory-organ": "corporate member of a supervisory organ",
  "corporate-member-of-an-administrative-organ": "corporate member of an administrative organ",
  "corporate-nominee-director": "corporate nominee director",
  "corporate-nominee-secretary": "corporate nominee secretary",
  "corporate-secretary": "corporate secretary",
  "director": "director",
  "general-partner-in-a-limited-partnership": "general partner in a limited partnership",
  "judicial-factor": "judicial factor",
  "limited-partner-in-a-limited-partnership": "limited partner in a limited partnership",
  "llp-designated-member": "designated member of a limited liability partnership",
  "llp-member": "member of a limited liability partnership",
  "manager-of-an-eeig": "manager of a European Economic Interest Grouping",
  "managing-officer": "managing officer",
  "member-of-a-management-organ": "member of a management organ",
  "member-of-a-supervisory-organ": "member of a supervisory organ",
  "member-of-an-administrative-organ": "member of an administrative organ",
  "nominee-director": "nominee director",
  "nominee-secretary": "nominee secretary",
  "person-authorised-to-accept": "person authorised to accept service",
  "person-authorised-to-represent": "person authorised to represent the company",
  "person-authorised-to-represent-and-accept": "person authorised to represent the company and accept service",
  "receiver-and-manager": "receiver and manager",
  "secretary": "secretary",
};

// A role that Companies House adds later shows as its own code.
const roleWords = (role) => (role ? (OFFICER_ROLE_WORDS[role] ?? role) : "no role");

const OFFICER_REASONS = {
  role: () => "holds a role the book does not carry",
  places: (places) => `is past the ${places} places of the officers sheet`,
};

const HOLDING_REASONS = {
  "class": () => "in a class the book does not carry",
  "not-whole": () => "not a whole number of shares",
  "no-holder": () => "with no holder",
  "places": (places) => `past the ${places} places of the register of members`,
};

const holdingWords = ({ shareClass, holder, shares }) =>
  `${shareClass ?? "unnamed class"}, ${holder ?? "no holder named"}, ${shares === null ? "no number of shares" : `${shares} ${Number(shares) === 1 ? "share" : "shares"}`}`;

const CLASSES_CARRIED = { "every-class": "every class", "largest-class": "the class with the largest nominal value" };

const NO_MEMBERS_REASONS = {
  "no-capital": "There is no statement of capital to give the value of each share",
  "not-looked-up": "The shareholders were not looked up",
};

const SENTENCES = {
  "capital": ({ filed, stated }) =>
    `The filed accounts show ${pounds(filed)} called up share capital and the statement of capital ${pounds(stated)}. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.`,
  "capital-currency": ({ currency }) => `The statement of capital is in ${currency}, not GBP, so the book carries no members.`,
  "corporation-tax-owed": ({ year, bookAmount, fileAmount }) =>
    `${FILED_YEARS[year]}: the book owes ${pounds(bookAmount)} Corporation Tax and the file ${pounds(fileAmount)}.`,
  "corporation-tax-worked": ({ year, bookAmount, fileAmount }) =>
    `${FILED_YEARS[year]}: the book works ${pounds(bookAmount)} Corporation Tax; the file states ${pounds(fileAmount)}. The accounts filed keep the file's figure.`,
  "depreciation": ({ year, amount }) =>
    `${FILED_YEARS[year]}: a depreciation charge of ${pounds(amount)} falls on no asset held at the start of the year.`,
  "disposal": ({ year, amount }) => `${FILED_YEARS[year]}: a disposal of ${pounds(amount)} net book value at no proceeds is not posted.`,
  "first-period": ({ issued }) =>
    `The company has filed no accounts, so the book starts empty.${issued === null ? "" : ` The statement of capital gives ${pounds(issued)} share capital issued; post it on the incorporation date.`}`,
  "fixed-assets-fall": ({ year, amount }) =>
    `${FILED_YEARS[year]}: fixed assets fall by ${pounds(amount)} more than the charge and the disposals in the fixed asset note.`,
  "fixed-assets-opening": ({ year, noteValue, balanceSheetValue, gap }) =>
    `${FILED_YEARS[year]}: the fixed asset note opens at a net book value of ${pounds(noteValue)} and the prior-year balance sheet states fixed assets of ${pounds(balanceSheetValue)}; the opening journal posts the gap of ${pounds(gap)} to the profit and loss account.`,
  "holding-left-out": (values) =>
    `The book leaves out a holding: ${holdingWords(values)}, ${HOLDING_REASONS[values.reason](values.places)}.`,
  "net-assets": ({ year, bookAmount, fileAmount }) =>
    `${FILED_YEARS[year]}: the book's net assets are ${pounds(bookAmount)} and the file's ${pounds(fileAmount)}.`,
  "no-figures": ({ date }) =>
    `The register holds accounts to ${dateInWords(date)}, but no figures could be read from them. Type the opening balances from the filed accounts.`,
  "no-members": ({ reason, hasPackage }) =>
    `${NO_MEMBERS_REASONS[reason]}, so the book lists no members.${hasPackage ? " Add them to the register of members in the spreadsheet package." : ""}`,
  "officers-left-out": ({ officers, places }) => {
    const each = officers.map(({ name, role, reason }) => `${name} (${roleWords(role)}) ${OFFICER_REASONS[reason](places)}`);
    return `The book leaves out ${officers.length} ${officers.length === 1 ? "officer" : "officers"}: ${each.join("; ")}.`;
  },
  "period": ({ start, end }) =>
    `The period runs ${dateInWords(start)} to ${dateInWords(end)}, which is not twelve whole months. The book file is available; the spreadsheet package is not.`,
  "periods-between": ({ end, nextEnd, from, to, accountsEnd }) =>
    `The book ends ${dateInWords(end)}, after the register's next period end ${dateInWords(nextEnd)}. ` +
    (accountsEnd === null
      ? `The register has no accounts from ${dateInWords(from)} to ${dateInWords(to)}, so type the opening balances at ${dateInWords(to)}.`
      : `The opening balances are those of the accounts to ${dateInWords(accountsEnd)}, the last on the register, so what the company did from ${dateInWords(from)} to ${dateInWords(to)} is not in them. Correct them from the accounts of that time.`),
  "profit-and-loss": ({ year, bookAmount, fileAmount }) =>
    `${FILED_YEARS[year]}: the book's profit and loss account is ${pounds(bookAmount)} and the file's ${pounds(fileAmount)}.`,
  "profit-before-tax": ({ year, bookAmount, fileAmount }) =>
    `${FILED_YEARS[year]}: the book's profit before tax is ${pounds(bookAmount)} and the file's ${pounds(fileAmount)}.`,
  "share-classes": ({ count, carried }) =>
    `The company has ${count} share classes and the book states one nominal value, so it holds the members of ${CLASSES_CARRIED[carried]}.`,
  "shareholders-date": ({ date }) =>
    `The members are stated as at ${date === null ? "a date the register does not give" : dateInWords(date)}; shares issued, bought back or transferred since are not in the book.`,
  "shareholdings-total": ({ shareClass, held, stated }) =>
    `The holdings of the ${shareClass} shares add up to ${held} and the statement of capital gives ${stated}.`,
  "stocks": ({ year, change, movement }) =>
    `${FILED_YEARS[year]}: the file states a change in stocks of ${pounds(change)} and its balance sheets a stock movement of ${pounds(movement)}.`,
};

/**
 * The English sentence of one difference between the register or a filed set
 * and the book.
 * @param {{code: string, values: Object}} difference - one of buildBookFromRegister's differences
 * @returns {string}
 */
export function registerDifferenceWords({ code, values }) {
  if (!Object.hasOwn(SENTENCES, code)) throw new Error(`There are no words for the code ${code}`);
  return SENTENCES[code](values);
}
