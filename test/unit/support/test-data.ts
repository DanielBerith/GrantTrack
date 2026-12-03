import { expect } from "vitest";
import { Funder, newItem } from "../../../src/domain/catalog/catalog-item.js";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import type { BudgetItem } from "../../../src/domain/grants/budget-line.js";
import { Grant, type GrantDetails } from "../../../src/domain/grants/grant.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const Now = new Date("2026-03-16T09:00:00Z");
export const Today = "2026-03-16";

export function on(date: string): Date {
  return new Date(`${date}T09:00:00Z`);
}

export const Details: GrantDetails = {
  title: "Community garden",
  total: 1_000,
  startsOn: "2026-01-01",
  endsOn: "2026-12-31",
  variancePercent: 10,
  thresholdPercent: 80,
};

export const Budget: BudgetItem[] = [
  { categoryId: 1, amount: 600 },
  { categoryId: 2, amount: 400 },
];

export function funder(id = 3): Funder {
  const created = new Funder(newItem(`FUNDER-${id}`, "Funder A"));
  created.assignId(id);
  return created;
}

let lastGrant = 0;

/** A draft of which budget lines 11 and 12 have 600 and 400. */
export function draft(details: Partial<GrantDetails> = {}, budget = Budget): Grant {
  const grant = Grant.draft("GR-1", { ...Details, ...details }, funder(), budget);
  grant.assignId(++lastGrant);
  grant.lines.forEach((line, i) => line.assignId(11 + i));
  return grant;
}

export function active(details: Partial<GrantDetails> = {}): Grant {
  const grant = draft(details);
  grant.activate();
  return grant;
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
