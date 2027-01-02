// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/diya-gl.co.uk/public/opening-balances.js
// The dialog that sets what a business held and owed when its year began. Each product's manifest
// lists its balances in the order of its own sheet; the engine says what each one is now and makes
// the change (app/lib/diya-gl-edits-opening.js). A Company's balances are a whole balance sheet, so
// its two sides are added up as the person types, and only a set that balances is saved.

(function (global) {
  "use strict";

  var TITLE = "Opening balances";

  /** The dialog's entry in the Records menu, for a product that has opening balances. */
  function offered(manifest) {
    return manifest.openingBalances ? [{ id: "opening", label: TITLE }] : [];
  }

  function pence(amount) {
    return Math.round(amount * 100);
  }

  function open(manifest, host) {
    var ui = global.DiyaGlFilingDialog;
    var dialog = ui.open("entry-window", TITLE, host.returnFocus);
    if (host.isExample()) {
      closeWith(
        dialog,
        "This is an example, so its opening balances do not change. Start a new book from the File menu, or open your own, and type them there.",
      );
      return;
    }
    host.engine().then(function (engine) {
      var lock = engine.openingBalancesLock(host.book());
      if (lock) closeWith(dialog, lockedWords(lock, host));
      else drawForm(dialog, manifest, engine, host);
    });
  }

  function closeWith(dialog, words) {
    var ui = global.DiyaGlFilingDialog;
    ui.add(dialog.box, "p", words, { id: "opening-refused" });
    var close = ui.add(ui.add(dialog.box, "div", "", { class: "filing-dialog-buttons" }), "button", "Close", {
      type: "button",
      class: "btn",
    });
    close.addEventListener("click", dialog.close);
    close.focus();
  }

  function lockedWords(lock, host) {
    var period = host.periodInWords(lock.periodStart, lock.periodEnd);
    return lock.kind === "close"
      ? "You closed the period " +
          period +
          " in this book. The opening balances are part of it, so they do not change while it is closed. Open the period again where you closed it, with the diya-gl command or your assistant."
      : "The accounts for " +
          period +
          " are filed, and the opening balances are part of them, so they do not change here. Put the correction in next year's book.";
  }

  function drawForm(dialog, manifest, engine, host) {
    var ui = global.DiyaGlFilingDialog;
    var box = dialog.box;
    var layout = manifest.openingBalances;
    var isSheet = layout.isBalanceSheet === true;
    if (isSheet) box.parentNode.classList.add("is-wide");
    layout.notes.forEach(function (words) {
      ui.add(box, "p", words);
    });
    var held = engine.openingBalancesOf(host.book(), host.lines());
    var wasOut = engine.openingBalanceDifference(host.book(), host.lines());
    if (wasOut) {
      ui.add(
        box,
        "p",
        engine.openingDifferenceInWords(wasOut) + " You can correct one balance and save it, and correct the next one after that.",
        { id: "opening-was-out" },
      );
    }
    var rows = [];

    layout.groups.forEach(function (group) {
      var fields = ui.add(box, "fieldset", "", { class: "opening-group" });
      ui.add(fields, "legend", group.title);
      group.balances.forEach(function (one) {
        var name = one.path.join(".");
        var balance = held.filter(function (candidate) {
          return candidate.path.join(".") === name;
        })[0];
        var input = ui.field(fields, one.label, "opening-" + one.path.join("-"), "decimal");
        if (balance.amount !== 0) input.value = host.fmtMoney(balance.amount);
        input.addEventListener("input", showTotals);
        rows.push({ label: one.label, balance: balance, input: input });
      });
    });
    var reason = ui.field(box, "Why they change", "opening-reason", "text");
    var totals = isSheet ? ui.add(box, "p", "", { id: "opening-totals", role: "status" }) : null;
    var message = ui.add(box, "p", "", { id: "opening-message", class: "filing-dialog-message", role: "alert" });
    var pressed = ui.buttons(box, { id: "opening-cancel", text: "Cancel" }, { id: "opening-save", text: "Save the opening balances" });
    pressed.dismiss.addEventListener("click", dialog.close);

    function figureOf(row) {
      return row.input.value.trim() === "" ? 0 : host.parseAmount(row.input.value);
    }

    // The two sides in pence, each box that is no amount yet taken as nil.
    function sides() {
      return rows.reduce(
        function (sum, row) {
          var figure = pence(figureOf(row) || 0);
          if (row.balance.isCapital) sum.capital += figure;
          else sum.assets += row.balance.side === "D" ? figure : -figure;
          return sum;
        },
        { assets: 0, capital: 0 },
      );
    }

    function sidesInWords(sum) {
      var apart = Math.abs(sum.assets - sum.capital) / 100;
      return (
        "Assets less debts come to " +
        host.fmtMoney(sum.assets / 100) +
        ", share capital and reserves to " +
        host.fmtMoney(sum.capital / 100) +
        "." +
        (apart === 0 ? " They balance." : " They are " + host.fmtMoney(apart) + " apart.")
      );
    }

    function showTotals() {
      if (totals) totals.textContent = sidesInWords(sides());
    }

    function refuse(control, words) {
      control.focus();
      throw new Error(words);
    }

    // The balances that changed, by their names in the book.
    function typed() {
      var changed = {};
      var count = 0;
      rows.forEach(function (row) {
        var figure = figureOf(row);
        if (figure === null) refuse(row.input, row.label + ": \u201c" + row.input.value.trim() + "\u201d is not an amount.");
        if (Math.abs(figure * 100 - pence(figure)) > 1e-6) refuse(row.input, row.label + " has part of a penny.");
        if (pence(figure) === pence(row.balance.amount)) return;
        count += 1;
        var path = row.balance.path;
        if (path.length === 1) changed[path[0]] = figure;
        else (changed[path[0]] = changed[path[0]] || {})[path[1]] = figure;
      });
      if (count === 0) refuse(rows[0].input, "No balance has changed.");
      if (isSheet && !wasOut && sides().assets !== sides().capital) {
        refuse(rows[0].input, sidesInWords(sides()) + " Change the balance that is wrong, and save them together.");
      }
      if (!reason.value.trim()) refuse(reason, "Say why the opening balances change, such as: left out of last year's sheet.");
      return changed;
    }

    pressed.act.addEventListener("click", function () {
      message.textContent = "";
      var balances;
      try {
        balances = typed();
      } catch (error) {
        message.textContent = error.message;
        return;
      }
      var why = reason.value.trim();
      function set() {
        return global.DiyaGlEdits.setOpeningBalances(host.book(), host.lines(), balances, why);
      }
      pressed.act.disabled = true;
      // Tried before the dialog closes, so that a refusal leaves what was typed in its boxes.
      set()
        .then(function (next) {
          var out = engine.openingBalanceDifference(next.book, next.lines);
          var stillOut = out ? " They are still " + engine.differenceAmount(out) + " out." : "";
          dialog.close();
          return host.commit(set, "change the opening balances", "Changed the opening balances." + stillOut, why).then(host.returnFocus);
        })
        .catch(function (error) {
          pressed.act.disabled = false;
          message.textContent = error.message;
        });
    });

    showTotals();
    rows[0].input.focus();
  }

  global.DiyaGlOpeningBalances = { offered: offered, open: open };
})(window);
