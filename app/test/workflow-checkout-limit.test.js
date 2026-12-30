// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// A checkout or a cdk deploy that hangs holds its job until a person restarts
// it. Each checkout has a time limit and a second try that starts only when
// the first one fails, and each cdk deploy runs under the timeout command.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { isDeepStrictEqual } from "util";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { load } from "js-yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = resolve(__dirname, "..", "..", ".github", "workflows");
const WORKFLOWS = readdirSync(WORKFLOWS_DIR)
  .filter((f) => /\.ya?ml$/.test(f))
  .sort();

const isCheckout = (step) => /^actions\/checkout@/.test(step?.uses ?? "");
const hasLimit = (step) => Number.isInteger(step["timeout-minutes"]) && step["timeout-minutes"] > 0;

function isSecondTry(first, second) {
  if (!isCheckout(second) || !first.id || first["continue-on-error"] !== true) return false;
  const firstCondition = String(first.if ?? "").replace(/^\$\{\{\s*|\s*\}\}$/g, "");
  const failed = `steps.${first.id}.outcome == 'failure'`;
  return (
    second.if === `\${{ ${firstCondition ? `${firstCondition} && ` : ""}${failed} }}` &&
    !second["continue-on-error"] &&
    second.uses === first.uses &&
    isDeepStrictEqual(second.with, first.with)
  );
}

function checkoutFaults(file, workflow) {
  const faults = [];
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const steps = job.steps ?? [];
    for (let i = 0; i < steps.length; i++) {
      if (!isCheckout(steps[i])) continue;
      const tries = [steps[i]];
      if (steps[i + 1] && isSecondTry(steps[i], steps[i + 1])) tries.push(steps[++i]);
      else faults.push(`${file} ${name}: a checkout has no second try`);
      if (!tries.every(hasLimit)) faults.push(`${file} ${name}: a checkout has no timeout-minutes`);
    }
  }
  return faults;
}

function deployFaults(file, workflow) {
  const faults = [];
  for (const [name, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      const commands = (step.run ?? "").replace(/\\\n\s*/g, " ").split("\n");
      for (const command of commands.filter((c) => /\bcdk deploy\b/.test(c))) {
        if (!/\btimeout (--\S+ )*\d+m npx cdk deploy\b/.test(command)) faults.push(`${file} ${name}: a cdk deploy has no timeout`);
      }
    }
  }
  return faults;
}

describe.each(WORKFLOWS)("%s", (file) => {
  const workflow = load(readFileSync(resolve(WORKFLOWS_DIR, file), "utf8"));

  it("gives each checkout a limit and a second try with the same inputs", () => {
    expect(checkoutFaults(file, workflow)).toEqual([]);
  });

  it("gives each cdk deploy a limit", () => {
    expect(deployFaults(file, workflow)).toEqual([]);
  });
});

describe("the checks on a small workflow", () => {
  const uses = "actions/checkout@abc";
  const first = { "id": "checkout", uses, "continue-on-error": true, "timeout-minutes": 3, "with": { "fetch-depth": 0 } };
  const second = { "if": "${{ steps.checkout.outcome == 'failure' }}", uses, "timeout-minutes": 3, "with": { "fetch-depth": 0 } };
  const without = (step, key) => Object.fromEntries(Object.entries(step).filter(([k]) => k !== key));
  const faults = (...steps) => checkoutFaults("a.yml", { jobs: { build: { steps } } });
  const NO_SECOND_TRY = "a.yml build: a checkout has no second try";
  const NO_LIMIT = "a.yml build: a checkout has no timeout-minutes";

  it("accepts a pair, and a pair that keeps the condition of its first try", () => {
    expect(faults(first, second)).toEqual([]);
    expect(
      faults({ ...first, if: "${{ inputs.full }}" }, { ...second, if: "${{ inputs.full && steps.checkout.outcome == 'failure' }}" }),
    ).toEqual([]);
  });

  it("names the job of a checkout with no limit on either try", () => {
    expect(faults(without(first, "timeout-minutes"), second)).toEqual([NO_LIMIT]);
    expect(faults(first, without(second, "timeout-minutes"))).toEqual([NO_LIMIT]);
  });

  it("names the job of a checkout with no second try", () => {
    expect(faults(first)).toEqual([NO_SECOND_TRY]);
    expect(faults(first, { run: "npm ci" })).toEqual([NO_SECOND_TRY]);
  });

  it.each([
    ["other inputs", first, { ...second, with: { "fetch-depth": 1 } }],
    ["no inputs", first, without(second, "with")],
    ["another version", first, { ...second, uses: "actions/checkout@def" }],
    ["no condition", first, without(second, "if")],
    ["the outcome of another step", first, { ...second, if: "${{ steps.other.outcome == 'failure' }}" }],
    ["the condition of the first try left out", { ...first, if: "${{ inputs.full }}" }, second],
    ["its own failure ignored", first, { ...second, "continue-on-error": true }],
    ["a first try that stops the job", without(first, "continue-on-error"), second],
  ])("refuses a second try with %s", (_, one, two) => {
    expect(faults(one, two)).toContain(NO_SECOND_TRY);
  });

  it("names the job of a cdk deploy with no limit", () => {
    const deploy = (run) => deployFaults("a.yml", { jobs: { deploy: { steps: [{ run }] } } });
    expect(deploy("cd infra \\\n  && npx cdk deploy \\\n  Stack")).toEqual(["a.yml deploy: a cdk deploy has no timeout"]);
    expect(deploy("timeout 5m npm ci\nnpx cdk deploy Stack")).toEqual(["a.yml deploy: a cdk deploy has no timeout"]);
    expect(deploy("timeout --kill-after=30s 15m npx cdk deploy \\\n  Stack")).toEqual([]);
  });
});
