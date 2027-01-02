// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/diya-gl.co.uk/public/held-back.js
//
// A book that needs what this page cannot work out yet: its lines and a button
// that saves it as it came. It shows what the book holds and no figure of it.

import { buildSaveArtifact, downloadArtifact } from "./save.js";

const COLUMNS = ["Date", "Journal", "Account", "Detail", "Side", "Amount"];

// A sale or a purchase states no side, because its document says which way it goes.
const SIDES = { D: "Debit", C: "Credit" };

const MONEY = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const capitalised = (word) => word.charAt(0).toUpperCase() + word.slice(1);

function accountNames(book) {
  const names = new Map();
  for (const accounts of Object.values(book.accounts ?? {})) {
    for (const [id, account] of Object.entries(accounts)) names.set(id, account.accountMainDescription);
  }
  return names;
}

function rowOf(cells, tag) {
  const row = document.createElement("tr");
  for (const text of cells) {
    const cell = document.createElement(tag);
    if (tag === "th") cell.scope = "col";
    cell.textContent = text;
    row.append(cell);
  }
  return row;
}

/**
 * Show the lines of the book and the button that saves it.
 * @param {HTMLElement} container - emptied first
 * @param {{book: Object, lines: Array}} held
 * @param {function(Date|string): string} dateInWords - a day as the rest of the page writes it
 */
export function showHeldBackBook(container, { book, lines }, dateInWords) {
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn btn-primary";
  save.id = "held-back-save";
  save.textContent = "Save the book as a DIYA-GL file";
  save.addEventListener("click", async () => {
    downloadArtifact(await buildSaveArtifact(book, lines, "diya-gl-zip"));
  });

  const names = accountNames(book);
  const table = document.createElement("table");
  table.id = "held-back-lines";
  table.className = "held-back-lines";
  const caption = table.createCaption();
  caption.textContent = `The ${lines.length} lines of ${book.entityInformation?.organizationIdentifier ?? "the book"}`;
  table.createTHead().append(rowOf(COLUMNS, "th"));
  table
    .createTBody()
    .append(
      ...lines.map((line) =>
        rowOf(
          [
            dateInWords(line.postingDate),
            capitalised(line.sourceJournalID),
            names.get(line.accountMainID) ?? line.accountMainID,
            line.detailComment ?? "",
            SIDES[line.debitCreditCode] ?? "",
            MONEY.format(line.amount),
          ],
          "td",
        ),
      ),
    );

  const scroller = document.createElement("div");
  scroller.className = "held-back-scroll";
  scroller.tabIndex = 0;
  scroller.setAttribute("role", "region");
  scroller.setAttribute("aria-label", "The lines of the book");
  scroller.append(table);
  container.replaceChildren(save, scroller);
}
