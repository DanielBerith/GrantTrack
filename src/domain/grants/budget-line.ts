import { Entity } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { round } from "../common/numbers.js";

export interface BudgetItem {
  categoryId: number;
  amount: number;
}

export interface BudgetLineState extends BudgetItem {
  spent: number;
  isThresholdReported: boolean;
}

/** The money for one category. */
export class BudgetLine extends Entity {
  readonly state: Readonly<BudgetLineState>;

  constructor(id: number, state: BudgetLineState) {
    super(id);
    this.state = state;
  }

  with(changes: Partial<BudgetLineState>): BudgetLine {
    return new BudgetLine(this.id, { ...this.state, ...changes });
  }
}

/** The most that can be spent on a budget of some amount. */
export function spendingLimit(amount: number, variancePercent: number): number {
  return round(amount * (1 + variancePercent / 100));
}

export function hasReached({ amount, spent }: BudgetLineState, thresholdPercent: number): boolean {
  return spent >= round((amount * thresholdPercent) / 100);
}

export function ensureWithinLimit({ amount, spent }: BudgetLineState, expense: number, variancePercent: number): void {
  const limit = spendingLimit(amount, variancePercent);
  if (round(spent + expense) > limit) {
    const left = round(limit - spent);
    throw new BusinessRuleError("over_budget_line", `Only ${left} can still be spent on this budget line, so ${expense} is too much.`);
  }
}
