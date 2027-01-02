// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// supported-versions-page.js — guides/what-diya-gl-opens.html: which accounts
// packages and which DIYA-GL books DIYA-GL opens, for a person who has one.
// Its tables are made from app/data/supported-versions.json.

import { HELP_PAGE, OPENS_PAGE, OPENS_QUESTION, DIYA_GL_URL, HELP_PRODUCTS, guidesPage } from "./help-page.js";
import { HELP_URL } from "./package-builder.js";
import { MONTHS, PRODUCT_WORDS, SUPPORTED_BOOK_FORMATS, SUPPORTED_WORKBOOK_LAYOUTS, dateInWords } from "./workbook-layouts.js";

// The reading promise covers what the site gave out from this day.
const GIVEN_OUT_FROM = "2025-01-01";

const SUPPORT = "support@diyaccounting.co.uk";

// The next year end that a package of the product can have: a Company's year
// ends with any month, and everyone else's on 5 April.
function nextYearEnd(product, yearEnd) {
  const [year, month] = yearEnd.split("-").map(Number);
  return product === "ltd" ? new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10) : `${year + 1}-04-05`;
}

// A name that the files or the tabs of an older package have, for the last year that it was made for.
function exampleName(product, { tabs, file }, yearEnd) {
  const [year, month, day] = yearEnd.split("-");
  if (file) return file.replace("{ddmmyy}", `${day}${month}${year.slice(2)}`);
  const firstMonth = product === "ltd" ? Number(month) % 12 : 3;
  const firstYear = product === "ltd" && firstMonth === 0 ? Number(year) : Number(year) - 1;
  return tabs.replace("{mon}", MONTHS[firstMonth]).replace("{yy}", String(firstYear).slice(2));
}

function olderSign(product, { knownBy, yearEnds }) {
  const example = exampleName(product, knownBy, yearEnds[1]);
  return knownBy.file ? `its file names have a date in them, such as ${example}` : `its month tabs have a year in them, such as ${example}`;
}

/**
 * What the page says of each product's packages.
 * @param {Object[]} layouts - the workbookLayouts of supported-versions.json
 * @returns {Array<{product: string, name: string, firstYearEnd: string, lastOlderYearEnd: string, olderSign: string}>}
 */
export function packageRows(layouts) {
  const products = HELP_PRODUCTS.map(({ product }) => product).filter((product) => layouts.some((layout) => layout.product === product));
  return products.map((product) => {
    const own = layouts.filter((layout) => layout.product === product);
    if (!own.some((layout) => layout.reads)) throw new Error(`The list has no layout of the product "${product}" that is read`);
    const [newestOlder] = own.filter((layout) => !layout.reads).sort((a, b) => b.yearEnds[1].localeCompare(a.yearEnds[1]));
    if (!newestOlder) throw new Error(`The list has no older layout of the product "${product}", so its first year end is not known`);
    return {
      product,
      name: PRODUCT_WORDS[product],
      firstYearEnd: nextYearEnd(product, newestOlder.yearEnds[1]),
      lastOlderYearEnd: newestOlder.yearEnds[1],
      olderSign: olderSign(product, newestOlder),
    };
  });
}

const cells = (row) =>
  `            <tr><th scope="row">${row[0]}</th>${row
    .slice(1)
    .map((cell) => `<td>${cell}</td>`)
    .join("")}</tr>`;

function table(caption, headings, rows) {
  return `<div class="table-scroll" role="region" aria-label="${caption}" tabindex="0"><table>
          <caption>${caption}</caption>
          <thead>
            <tr>${headings.map((heading) => `<th scope="col">${heading}</th>`).join("")}</tr>
          </thead>
          <tbody>
${rows.map(cells).join("\n")}
          </tbody>
        </table></div>`;
}

/**
 * The page, guides/what-diya-gl-opens.html.
 * @param {{bookFormats: Object[], workbookLayouts: Object[]}} [supported]
 * @returns {string}
 */
export function supportedVersionsPage(
  { bookFormats, workbookLayouts } = {
    bookFormats: SUPPORTED_BOOK_FORMATS,
    workbookLayouts: SUPPORTED_WORKBOOK_LAYOUTS,
  },
) {
  const packages = packageRows(workbookLayouts);
  const books = [...bookFormats].sort((a, b) => b.format.localeCompare(a.format, "en", { numeric: true }));
  return guidesPage({
    title: "Which packages and books DIYA-GL opens - DIY Accounting Spreadsheets",
    description:
      "See whether DIYA-GL opens your accounts package or your DIYA-GL book, how to tell which package you have, and what to do with an older one.",
    pageUrl: `${HELP_URL}${OPENS_PAGE}`,
    trail: [
      { name: "Help", href: HELP_PAGE, url: HELP_URL },
      { name: "What DIYA-GL opens", url: `${HELP_URL}${OPENS_PAGE}` },
    ],
    up: "../",
    source: "app/bin/build-supported-versions-page.js: edit app/data/supported-versions.json or app/lib/supported-versions-page.js",
    main: `
      <article class="manual">
        <h2>${OPENS_QUESTION}</h2>
        <p>DIYA-GL opens your accounts package when this site gave it out on or after ${dateInWords(GIVEN_OUT_FROM)}, for a year in the table below. It also opens every DIYA-GL book in the last table. You keep your own file: you do not copy your records into a newer package.</p>
        <section aria-labelledby="packages">
        <h3 id="packages">Accounts packages</h3>
        ${table(
          "The packages that DIYA-GL opens",
          ["Package", "Opens when the year ends on", "Does not open yet when the year ended on"],
          packages.map(({ name, firstYearEnd, lastOlderYearEnd }) => [
            name,
            `${dateInWords(firstYearEnd)} or later`,
            `${dateInWords(lastOlderYearEnd)} or earlier`,
          ]),
        )}
        </section>
        <section aria-labelledby="which-package">
        <h3 id="which-package">See which package you have</h3>
        <p>The name of the zip has the year end in it. For example, GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip is for the year to 31 March 2026.</p>
        <p>If you no longer have the zip, look at the workbooks. You have an older package when:</p>
        <ul>
${packages.map(({ name, olderSign: sign }) => `          <li>${name}: ${sign}.</li>`).join("\n")}
        </ul>
        </section>
        <section aria-labelledby="older-package">
        <h3 id="older-package">If you have an older package</h3>
        <p>Your file is fine. To use its records in DIYA-GL, do one of these:</p>
        <ul>
          <li>Send the zip to <a href="mailto:${SUPPORT}">${SUPPORT}</a>. We tell you when DIYA-GL opens it.</li>
          <li><a href="${DIYA_GL_URL}/">Start a new book in DIYA-GL</a> and type the figures.</li>
        </ul>
        </section>
        <section aria-labelledby="books">
        <h3 id="books">DIYA-GL books</h3>
        <p>A DIYA-GL book is the file of your records that DIYA-GL saves. An older book opens as it is, and DIYA-GL saves it in the newest format.</p>
        ${table(
          "The DIYA-GL books that DIYA-GL opens",
          ["Format of the book", "Saved in this format from", "Does it open?"],
          books.map(({ format, writtenFrom, reads, writes }) => [
            format,
            dateInWords(writtenFrom),
            reads ? (writes ? "Yes. New books have this format" : "Yes") : "Not yet",
          ]),
        )}
        </section>
      </article>`,
  });
}
