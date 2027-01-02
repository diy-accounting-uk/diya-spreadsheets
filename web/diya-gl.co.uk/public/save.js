// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// save.js — the current book turned into a download, through the same
// engine bundle the rest of the page reads from.
//
// writeDiyaGlZip and writeBookJson (app/lib/diya-gl-interchange.js, the same
// module the CLI's export.js writes through) turn the book into the diya-gl
// zip and the single-file JSON downloads. savePackageZip (the spreadsheet
// package) reads the templates the site serves, through bundle-resources.js.
// The other two need R -- shell.js passes it
// in through extras.report, the same document window.DIYA_GL_SNAPSHOT.report
// already carries, so nothing here recomputes a result the page already has.

const ENGINE_MODULE = "./engine/diya-gl-engine.js";
const RESOURCES_MODULE = "./bundle-resources.js";

const ZIP_MIME = "application/zip";
const JSON_MIME = "application/json";

// The business name turned into a file-name-safe slug: lower case, runs of
// anything that is not a letter or digit collapsed to one hyphen, no
// leading or trailing hyphen. A book with no name yet (should not happen --
// the schema requires organizationIdentifier) falls back to a plain label
// rather than producing an empty file name.
function businessSlug(book) {
  const name = (book.entityInformation && book.entityInformation.organizationIdentifier) || "";
  const slug = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "diya-gl-book";
}

function longDate(value) {
  const iso = value instanceof Date ? value.toISOString() : String(value);
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

// A company's package holds twelve monthly sheets, a year of payroll and a year of tax rates, so
// the engine refuses a company book of any other period. This says why, in plain words, before it does.
function refuseUnlessCompanyYear(engine, book) {
  const productName = book.entityInformation && book.entityInformation["diya-gl:product"];
  if (engine.productIdOf(productName) !== "ltd") return;
  const { periodCoveredStart: start, periodCoveredEnd: end } = book.documentInfo;
  if (engine.isTwelveWholeMonths(start, end)) return;
  throw new Error(
    `No package is built for the period ${longDate(start)} to ${longDate(end)}. A package needs twelve whole months, from the first of a month. Save the book as a diya-gl file instead.`,
  );
}

/**
 * The current book turned into downloadable bytes.
 *
 * @param {Object} book - parsed book.toml
 * @param {Array} lines - parsed lines.jsonl entries
 * @param {"diya-gl-zip"|"json"|"package"} format
 * @param {Object} [extras] - {report, bookchecks?, overtyped?}; no report for a book whose figures are held back
 * @returns {Promise<{bytes: Uint8Array, filename: string, mimeType: string, leftOut?: Array, codeLost?: Array, movedPayslips?: Array}>} leftOut: the
 *   lines of the book that the spreadsheet package does not hold, when there are any; codeLost: the ones it holds without
 *   their tax code; movedPayslips: the payslips that it has in another tax month
 */
export async function buildSaveArtifact(book, lines, format, extras) {
  const engine = await import(ENGINE_MODULE);
  const withExtras = extras || {};
  if (format === "package") {
    refuseUnlessCompanyYear(engine, book);
    const { browserResourceLoader } = await import(RESOURCES_MODULE);
    const { zip, filename, ...differing } = await engine.savePackageZip(book, lines, { resources: browserResourceLoader() });
    return { bytes: zip, filename, mimeType: ZIP_MIME, ...differing };
  }
  if (!withExtras.report && !engine.figuresHeldBack(book)) {
    throw new Error(`buildSaveArtifact: format "${format}" needs extras.report, the current R document.`);
  }
  const slug = businessSlug(book);
  if (format === "json") {
    const text = engine.writeBookJson(book, lines);
    return { bytes: new TextEncoder().encode(text), filename: `${slug}-diya-gl.json`, mimeType: JSON_MIME };
  }
  const zipOptions = { book, lines, report: withExtras.report };
  if (withExtras.bookchecks !== undefined) zipOptions.bookchecks = withExtras.bookchecks;
  if (withExtras.overtyped !== undefined) zipOptions.overtyped = withExtras.overtyped;
  const bytes = await engine.writeDiyaGlZip(zipOptions);
  return { bytes, filename: `${slug}-diya-gl.zip`, mimeType: ZIP_MIME };
}

const escaped = (text) => String(text).replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

function accountName(book, id) {
  const declared = Object.values(book.accounts || {}).find((accounts) => accounts[id]);
  return (declared && declared[id].accountMainDescription) || id;
}

/** What the toast says beside the file's name of what is not in it, or is there on another day. */
export function differingInWords({ leftOut = [], codeLost = [], movedPayslips = [] }) {
  const lines = leftOut.length === 1 ? "One line of the book is not in it." : `${leftOut.length} lines of the book are not in it.`;
  const codes =
    codeLost.length === 1 ? "One line is in it without its tax code." : `${codeLost.length} lines are in it without their tax codes.`;
  const moved =
    movedPayslips.length === 1 ? "One payslip has another date in it." : `${movedPayslips.length} payslips have another date in it.`;
  return [leftOut.length > 0 && lines, codeLost.length > 0 && codes, movedPayslips.length > 0 && moved].filter(Boolean).join(" ");
}

/**
 * The lines of a book that its spreadsheet package does not hold, and the ones it holds without their tax code: the
 * date, account, amount and reason of each. After them, the payslips that it has in another tax month.
 * @param {{leftOut?: Array, codeLost?: Array, movedPayslips?: Array}} artifact
 * @param {Object} book - the book that was saved
 * @param {{date: Function, money: Function}} format - the page's own formatters
 * @returns {string} HTML
 */
export function differingHtml({ leftOut = [], codeLost = [], movedPayslips = [] }, book, format) {
  return (
    listHtml(
      leftOut,
      leftOut.length === 1 ? "This line is not in the spreadsheet." : "These lines are not in the spreadsheet.",
      book,
      format,
    ) +
    listHtml(
      codeLost,
      codeLost.length === 1
        ? "The tax code of this line is not in the spreadsheet."
        : "The tax codes of these lines are not in the spreadsheet.",
      book,
      format,
    ) +
    movedPayslipsHtml(movedPayslips, format)
  );
}

function listHtml(lines, said, book, format) {
  if (lines.length === 0) return "";
  const items = lines.map(
    ({ date, account, amount, reason }) =>
      `<li><span>${escaped(`${format.date(date)}, ${accountName(book, account)}`)}</span> ` +
      `<span class="vat-left-out-amount">${escaped(format.money(amount))}</span>` +
      `<span class="vat-left-out-reason">${escaped(reason.charAt(0).toUpperCase() + reason.slice(1))}</span></li>`,
  );
  return `<div class="vat-gap-note vat-left-out"><p>${said} Your book keeps ${lines.length === 1 ? "it" : "them"}.</p><ul>${items.join("")}</ul></div>`;
}

// The payslips that the package has in another tax month than the book: the two days, the person and the PAYE of each.
function movedPayslipsHtml(moved, format) {
  if (moved.length === 0) return "";
  const said = moved.length === 1 ? "This payslip has" : "These payslips have";
  const items = moved.map(
    ({ date, paidOn, employee, paye }) =>
      `<li><span>${escaped(`${format.date(date)}, ${employee}`)}</span> ` +
      `<span class="vat-left-out-amount">${escaped(format.money(paye))}</span>` +
      `<span class="vat-left-out-reason">${escaped(`In the spreadsheet on ${format.date(paidOn)}. The amount is the PAYE that moves to that tax month.`)}</span></li>`,
  );
  return (
    `<div class="vat-gap-note vat-left-out"><p>${said} another date in the spreadsheet, because each month’s sheet has one date for all its payslips. ` +
    `Your book keeps ${moved.length === 1 ? "its own date" : "their own dates"}.</p><ul>${items.join("")}</ul></div>`
  );
}

/**
 * Hands the browser an artifact to save: a Blob, an anchor with a download
 * attribute, one synthetic click. Nothing is uploaded -- the bytes never
 * leave this function.
 */
export function downloadArtifact({ bytes, filename, mimeType }) {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
