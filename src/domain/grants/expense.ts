import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";

export const ExpenseStatuses = ["Recorded", "Voided"] as const;
export type ExpenseStatus = (typeof ExpenseStatuses)[number];

export interface ExpenseDetails {
  budgetLineId: number;
  spentOn: DateOnly;
  amount: number;
  description: string;
  /** Where the expense is found in the accounts. */
  reference: string | null;
}

export interface ExpenseState extends ExpenseDetails {
  id: number;
  version: number;
  number: string;
  grantId: number;
  status: ExpenseStatus;
  recordedOn: DateOnly;
  recordedBy: string;
  voidedOn: DateOnly | null;
  voidedBy: string | null;
  voidReason: string | null;
}

export class Expense extends AggregateRoot {
  static readonly MaxAmount = 100_000_000;
  static readonly DescriptionMaxLength = 300;
  static readonly ReferenceMaxLength = 50;
  static readonly Transitions = new StatusTransitions<ExpenseStatus>("Expense", ExpenseStatuses).allow("Recorded", "Voided");

  readonly state: Readonly<ExpenseState>;
  readonly #state: ExpenseState;

  private constructor(state: ExpenseState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static record(sequence: number, grantId: number, details: ExpenseDetails, actor: string, now: Date): Expense {
    const { budgetLineId, spentOn, amount, description, reference } = details;
    return new Expense({
      id: 0,
      version: 0,
      number: `EXP-${String(sequence).padStart(6, "0")}`,
      grantId,
      budgetLineId,
      spentOn,
      amount: Guard.range(amount, "Amount", 0.01, Expense.MaxAmount),
      description: Guard.text(description, "Description", Expense.DescriptionMaxLength),
      reference: Guard.optionalText(reference, "Reference", Expense.ReferenceMaxLength),
      status: "Recorded",
      recordedOn: dateOf(now),
      recordedBy: actor,
      voidedOn: null,
      voidedBy: null,
      voidReason: null,
    });
  }

  static restore(state: ExpenseState): Expense {
    return new Expense(state);
  }

  void(reason: string, actor: string, now: Date): void {
    const voidReason = Guard.text(reason, "Reason", Expense.DescriptionMaxLength);
    Expense.Transitions.ensureCanTransition(this.#state.status, "Voided");
    Object.assign(this.#state, { status: "Voided", voidedOn: dateOf(now), voidedBy: actor, voidReason });
  }
}
