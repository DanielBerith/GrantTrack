import { monthOf, nextMonth, type Month } from "../common/months.js";
import type { DateOnly } from "../common/dates.js";
import { sumBy } from "../common/numbers.js";

export interface SpendingFact {
  categoryId: number;
  spentOn: DateOnly;
  amount: number;
}

export interface MonthlySpending {
  month: Month;
  amount: number;
  /** Everything since the start of the period. */
  total: number;
}

export function spendingPerMonth(facts: readonly SpendingFact[], from: DateOnly, to: DateOnly): MonthlySpending[] {
  const months: MonthlySpending[] = [];
  for (let month = monthOf(from); month <= monthOf(to); month = nextMonth(month)) {
    const amount = sumBy(
      facts.filter((fact) => monthOf(fact.spentOn) === month),
      (fact) => fact.amount,
    );
    months.push({ month, amount, total: sumBy([months.at(-1)?.total ?? 0, amount], (value) => value) });
  }
  return months;
}

/** The categories that cost the most come first. */
export function spendingPerCategory(facts: readonly SpendingFact[]): { categoryId: number; amount: number }[] {
  return [...new Set(facts.map((fact) => fact.categoryId))]
    .map((categoryId) => ({
      categoryId,
      amount: sumBy(
        facts.filter((fact) => fact.categoryId === categoryId),
        (fact) => fact.amount,
      ),
    }))
    .toSorted((a, b) => b.amount - a.amount || a.categoryId - b.categoryId);
}
