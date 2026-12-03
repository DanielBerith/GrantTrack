import { clamp, round, sumBy } from "../common/numbers.js";
import { daysBetween, type DateOnly } from "../common/dates.js";
import { spendingLimit } from "./budget-line.js";
import type { Grant } from "./grant.js";

export interface LineSummary {
  id: number;
  categoryId: number;
  budget: number;
  spent: number;
  remaining: number;
  /** What can still be spent with the allowed variance. */
  available: number;
  spentPercent: number;
}

export interface GrantSummary {
  budget: number;
  spent: number;
  remaining: number;
  received: number;
  toReceive: number;
  /** Received money that wasn't spent. It is negative when more was spent than received. */
  balance: number;
  spentPercent: number;
  elapsedPercent: number;
  lines: LineSummary[];
}

export function grantSummary(grant: Grant, today: DateOnly): GrantSummary {
  const { total, received, startsOn, endsOn, variancePercent } = grant.state;
  const { spent } = grant;
  const lines = grant.lines.map(({ id, state: line }) => ({
    id,
    categoryId: line.categoryId,
    budget: line.amount,
    spent: line.spent,
    remaining: round(line.amount - line.spent),
    available: round(spendingLimit(line.amount, variancePercent) - line.spent),
    spentPercent: percent(line.spent, line.amount),
  }));
  return {
    budget: total,
    spent,
    remaining: round(total - spent),
    received,
    toReceive: round(total - received),
    balance: round(received - spent),
    spentPercent: percent(spent, total),
    elapsedPercent: percent(
      clamp(daysBetween(startsOn, today) + 1, 0, daysBetween(startsOn, endsOn) + 1),
      daysBetween(startsOn, endsOn) + 1,
    ),
    lines,
  };
}

export interface FunderSummary {
  funderId: number;
  grants: number;
  budget: number;
  spent: number;
  remaining: number;
  received: number;
}

/** What every funder gives, the largest first. */
export function funderSummaries(grants: readonly Grant[]): FunderSummary[] {
  return [...new Set(grants.map((grant) => grant.state.funderId))]
    .map((funderId) => {
      const own = grants.filter((grant) => grant.state.funderId === funderId);
      const budget = sumBy(own, (grant) => grant.state.total);
      const spent = sumBy(own, (grant) => grant.spent);
      const received = sumBy(own, (grant) => grant.state.received);
      return { funderId, grants: own.length, budget, spent, remaining: round(budget - spent), received };
    })
    .toSorted((a, b) => b.budget - a.budget || a.funderId - b.funderId);
}

function percent(part: number, whole: number): number {
  return round((100 * part) / whole, 1);
}
