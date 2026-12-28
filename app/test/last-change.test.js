// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// When a path last changed: this repository's first commit answers from the
// record of before it, and a later commit answers for itself.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { historyBeforeMove, lastChange } from "../../scripts/last-change.mjs";
import { readPackageFacts } from "../../scripts/package-facts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACKAGE = "packages/GB Accounts Self Employed 2027-04-05 (Apr27) Excel 2007/a.txt";
const change = (epoch, day) => ({ authorEpoch: epoch, commitEpoch: epoch, day });
const RECORD = {
  packagesChangeDays: ["2026-03-01", "2026-05-01", "2026-06-01"],
  lastChange: { "app/templates/se": change(1000, "2026-05-01"), "app/templates/payslip": change(2000, "2026-06-01") },
};

let root;
const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const commit = (day) => {
  const at = `${day}T12:00:00Z`;
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, stdio: "pipe" });
  git("add", "-A");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "-qm",
    day,
  );
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "last-change-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  write("scripts/history-before-move.json", JSON.stringify(RECORD));
  write("app/templates/se/a", "a");
  write("app/templates/payslip/a", "a");
  write("other", "a");
  write(PACKAGE, "a");
  commit("2026-12-28");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the last change of a path", () => {
  it("comes from the record while the first commit is the last one to hold the path", () => {
    expect(lastChange("app/templates/se", root)).toEqual(change(1000, "2026-05-01"));
    expect(lastChange(join(root, "app/templates/se"), root).commitEpoch).toBe(1000);
  });

  it("is the latest of several paths", () => {
    expect(lastChange(["app/templates/se", "app/templates/payslip"], root).commitEpoch).toBe(2000);
  });

  it("comes from git after a later commit, and for a path that the record does not hold", () => {
    write("app/templates/se/a", "b");
    commit("2027-01-10");
    expect(lastChange(["app/templates/se", "app/templates/payslip"], root).day).toBe("2027-01-10");
    expect(lastChange("other", root).day).toBe("2026-12-28");
  });

  it("is undefined for a path that git does not know", () => {
    expect(lastChange("absent", root)).toBeUndefined();
  });
});

describe("the packages' line after the first commit", () => {
  it("counts the recorded days, and never the first commit", () => {
    expect(readPackageFacts(root, new Date("2026-12-29T12:00:00Z"))).toContain("on 2 days since 6 April 2026, most recently on 1 June.");
  });

  it("adds the days of the later commits", () => {
    write(PACKAGE, "b");
    commit("2027-01-10");
    expect(readPackageFacts(root, new Date("2027-01-11T12:00:00Z"))).toContain(
      "on 3 days since 6 April 2026, most recently on 10 January.",
    );
  });
});

describe("this repository's record", () => {
  it("holds a day and two times for each path, and the template folders that the generate workflows name", () => {
    const { lastChange: recorded, packagesChangeDays } = historyBeforeMove(ROOT);
    for (const name of ["bst", "ltd", "se", "taxi", "payslip"]) expect(existsSync(join(ROOT, "app/templates", name))).toBe(true);
    expect(Object.keys(recorded)).toEqual(expect.arrayContaining(["bst", "ltd", "se", "taxi", "payslip"].map((n) => `app/templates/${n}`)));
    const days = [...packagesChangeDays, ...Object.values(recorded).map(({ day }) => day)];
    expect(days.filter((day) => !/^\d{4}-\d{2}-\d{2}$/.test(day))).toEqual([]);
    expect(Object.values(recorded).every((c) => c.authorEpoch > 0 && c.commitEpoch > 0)).toBe(true);
  });
});
