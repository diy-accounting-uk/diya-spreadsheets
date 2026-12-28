// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// last-change.mjs — when a path last changed, from git log.
//
// This repository started from one commit on 28 December 2026, so git answers
// that commit for each path that has not changed since. For those paths the
// dates come from history-before-move.json, which holds the dates of the
// repository's earlier history.
//
//   node scripts/last-change.mjs app/templates/bst    prints the commit time, in seconds

import { execFileSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { dirname, relative, resolve } from "path";
import { fileURLToPath } from "url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD_PATH = "scripts/history-before-move.json";

/** The record of the dates before the first commit, or null in a repository that has none. */
export function historyBeforeMove(root = ROOT) {
  const path = resolve(root, RECORD_PATH);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

/** The hashes of the commits that have no parent. */
export function firstCommits(root = ROOT) {
  return execFileSync("git", ["rev-list", "--max-parents=0", "HEAD"], { cwd: root, encoding: "utf8" }).trim().split("\n");
}

/**
 * The latest change to any of the paths, or undefined for paths that git does not know.
 * @param {string|string[]} paths - absolute, or relative to the root
 * @param {string} [root]
 * @returns {{authorEpoch: number, commitEpoch: number, day: string}|undefined}
 */
export function lastChange(paths, root = ROOT) {
  const list = [paths].flat().map((path) => relative(root, resolve(root, path)));
  const out = execFileSync("git", ["log", "-1", "--format=%H %at %ct %cs", "--", ...list], { cwd: root, encoding: "utf8" }).trim();
  if (!out) return undefined;
  const [hash, authorEpoch, commitEpoch, day] = out.split(" ");
  const record = historyBeforeMove(root);
  if (record && firstCommits(root).includes(hash)) {
    const earlier = list
      .map((path) => record.lastChange[path])
      .filter(Boolean)
      .sort((a, b) => b.commitEpoch - a.commitEpoch)[0];
    if (earlier) return earlier;
  }
  return { authorEpoch: Number(authorEpoch), commitEpoch: Number(commitEpoch), day };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const change = process.argv.length > 2 ? lastChange(process.argv.slice(2)) : undefined;
  if (!change) {
    console.error("usage: node scripts/last-change.mjs <path>...   (each path must be in git)");
    process.exit(1);
  }
  console.log(change.commitEpoch);
}
