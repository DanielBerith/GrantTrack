import type { Funder } from "../catalog/catalog-item.js";
import { dateOf, daysBetween, type DateOnly } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { round, sumBy } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";
import { BudgetLine, ensureWithinLimit, hasReached, type BudgetItem } from "./budget-line.js";

export const GrantStatuses = ["Draft", "Active", "Closed", "Cancelled"] as const;
export type GrantStatus = (typeof GrantStatuses)[number];

export interface GrantDetails {
  title: string;
  total: number;
  startsOn: DateOnly;
  endsOn: DateOnly;
  /** How far a budget line can be overspent. */
  variancePercent: number;
  /** The part of a budget line at which it is announced. */
  thresholdPercent: number;
}

export interface GrantState extends GrantDetails {
  id: number;
  version: number;
  code: string;
  funderId: number;
  received: number;
  status: GrantStatus;
  isEndReported: boolean;
  closedOn: DateOnly | null;
  closingNote: string | null;
}

interface GrantEvent extends DomainEvent {
  readonly grantId: number;
  readonly grantCode: string;
}

export interface BudgetThresholdReached extends GrantEvent {
  readonly type: "BudgetThresholdReached";
  readonly budgetLineId: number;
  readonly budget: number;
  readonly spent: number;
}

export interface GrantEndingSoon extends GrantEvent {
  readonly type: "GrantEndingSoon";
  readonly endsOn: DateOnly;
  readonly daysLeft: number;
}

export class Grant extends AggregateRoot {
  static readonly CodeMaxLength = 30;
  static readonly TitleMaxLength = 200;
  static readonly NoteMaxLength = 500;
  static readonly MaxAmount = 1_000_000_000;
  /** Days before the end at which a grant is announced. */
  static readonly NoticeDays = 60;
  static readonly Transitions = new StatusTransitions<GrantStatus>("Grant", GrantStatuses)
    .allow("Draft", "Active", "Cancelled")
    .allow("Active", "Closed");

  readonly state: Readonly<GrantState>;
  readonly #state: GrantState;
  readonly #lines: BudgetLine[];

  private constructor(state: GrantState, lines: readonly BudgetLine[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#lines = [...lines];
  }

  static draft(code: string, details: GrantDetails, funder: Funder, budget: readonly BudgetItem[]): Grant {
    const state: GrantState = {
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Grant.CodeMaxLength),
      title: "",
      funderId: funder.id,
      total: 0,
      startsOn: "",
      endsOn: "",
      variancePercent: 0,
      thresholdPercent: 0,
      received: 0,
      status: "Draft",
      isEndReported: false,
      closedOn: null,
      closingNote: null,
    };
    const grant = new Grant(state, []);
    grant.update(details, funder, budget);
    return grant;
  }

  static restore(state: GrantState, lines: readonly BudgetLine[]): Grant {
    return new Grant(state, lines);
  }

  get code(): string {
    return this.#state.code;
  }

  get lines(): readonly BudgetLine[] {
    return this.#lines;
  }

  get budget(): number {
    return sumBy(this.#lines, (line) => line.state.amount);
  }

  get spent(): number {
    return sumBy(this.#lines, (line) => line.state.spent);
  }

  /** Changes a draft, with its whole budget. */
  update(details: GrantDetails, funder: Funder, budget: readonly BudgetItem[]): void {
    const { total, startsOn, endsOn, variancePercent, thresholdPercent } = details;
    if (this.#state.status !== "Draft") {
      throw new BusinessRuleError("grant_started", `Grant ${this.code} is no longer a draft.`);
    }
    if (endsOn < startsOn) {
      throw new BusinessRuleError("ends_before_start", "A grant can't end before it starts.");
    }
    const planned = sumBy(budget, (item) => Guard.range(item.amount, "Amount", 0.01, Grant.MaxAmount));
    if (planned > total) {
      throw new BusinessRuleError("budget_over_total", `The budget lines add up to ${planned}, which is more than the total of ${total}.`);
    }
    Object.assign(this.#state, {
      title: Guard.text(details.title, "Title", Grant.TitleMaxLength),
      total: Guard.range(total, "Total", 0.01, Grant.MaxAmount),
      variancePercent: Guard.range(variancePercent, "Variance", 0, 100),
      thresholdPercent: Guard.range(thresholdPercent, "Threshold", 1, 100),
      startsOn,
      endsOn,
      funderId: funder.id,
    });
    const lines = budget.map(({ categoryId, amount }) => {
      const current = this.#lines.find((line) => line.state.categoryId === categoryId);
      return current?.with({ amount }) ?? new BudgetLine(0, { categoryId, amount, spent: 0, isThresholdReported: false });
    });
    this.#lines.splice(0, this.#lines.length, ...lines);
  }

  activate(): void {
    Grant.Transitions.ensureCanTransition(this.#state.status, "Active");
    if (this.budget !== this.#state.total) {
      throw new BusinessRuleError("budget_incomplete", `The budget lines add up to ${this.budget} of ${this.#state.total}.`);
    }
    this.#state.status = "Active";
  }

  cancel(): void {
    Grant.Transitions.ensureCanTransition(this.#state.status, "Cancelled");
    this.#state.status = "Cancelled";
  }

  /** Closes the grant once nothing is expected from either side. */
  close(open: { reports: number; tranches: number }, note: string | null, now: Date): void {
    const closingNote = Guard.optionalText(note, "Note", Grant.NoteMaxLength);
    Grant.Transitions.ensureCanTransition(this.#state.status, "Closed");
    if (open.reports > 0) {
      throw new BusinessRuleError("reports_open", `Reports that weren't submitted yet: ${open.reports}.`);
    }
    if (open.tranches > 0) {
      throw new BusinessRuleError("tranches_open", `Tranches that weren't released or cancelled yet: ${open.tranches}.`);
    }
    Object.assign(this.#state, { status: "Closed", closedOn: dateOf(now), closingNote });
  }

  /** Gives more time for the same money. */
  extend(endsOn: DateOnly): void {
    this.ensureActive();
    if (endsOn <= this.#state.endsOn) {
      throw new BusinessRuleError("not_later", `The grant already runs until ${this.#state.endsOn}.`);
    }
    Object.assign(this.#state, { endsOn, isEndReported: false });
  }

  spend(budgetLineId: number, amount: number, spentOn: DateOnly, now: Date): void {
    const { startsOn, endsOn, variancePercent, thresholdPercent } = this.#state;
    this.ensureActive();
    if (spentOn < startsOn || spentOn > endsOn) {
      throw new BusinessRuleError("outside_grant_dates", `The grant runs from ${startsOn} to ${endsOn}, so it doesn't cover ${spentOn}.`);
    }
    if (spentOn > dateOf(now)) {
      throw new BusinessRuleError("date_in_future", `${spentOn} is still to come.`);
    }
    const line = this.lineWith(budgetLineId).state;
    ensureWithinLimit(line, amount, variancePercent);
    const spent = round(line.spent + amount);
    const isReached = hasReached({ ...line, spent }, thresholdPercent);
    this.#replace(budgetLineId, { spent, isThresholdReported: isReached });
    if (isReached && !line.isThresholdReported) {
      this.raise((): BudgetThresholdReached => ({
        type: "BudgetThresholdReached",
        ...this.#about(now),
        budgetLineId,
        budget: line.amount,
        spent,
      }));
    }
  }

  /** Gives money back to a budget line. Its threshold can then be reached again. */
  takeBack(budgetLineId: number, amount: number): void {
    this.ensureActive();
    const line = this.lineWith(budgetLineId).state;
    const spent = round(line.spent - amount);
    const isThresholdReported = line.isThresholdReported && hasReached({ ...line, spent }, this.#state.thresholdPercent);
    this.#replace(budgetLineId, { spent, isThresholdReported });
  }

  /** Never more than the total. */
  receive(amount: number): void {
    this.ensureActive();
    const { received, total } = this.#state;
    if (round(received + amount) > total) {
      throw new BusinessRuleError("over_grant_total", `Only ${round(total - received)} of the grant can still be received.`);
    }
    this.#state.received = round(received + amount);
  }

  /** Announces the end of the grant once. An extension makes it start over. */
  reportEnd(now: Date): void {
    const { endsOn, isEndReported, status } = this.#state;
    const daysLeft = daysBetween(dateOf(now), endsOn);
    if (status === "Active" && !isEndReported && daysLeft >= 0 && daysLeft <= Grant.NoticeDays) {
      this.#state.isEndReported = true;
      this.raise((): GrantEndingSoon => ({ type: "GrantEndingSoon", ...this.#about(now), endsOn, daysLeft }));
    }
  }

  ensureActive(): void {
    if (this.#state.status !== "Active") {
      throw new BusinessRuleError("grant_not_active", `Grant ${this.code} isn't active.`);
    }
  }

  /** Tranches and reports can be planned until the grant is over. */
  ensureOpen(): void {
    if (Grant.Transitions.isFinal(this.#state.status)) {
      throw new BusinessRuleError("grant_over", `Grant ${this.code} is ${this.#state.status.toLowerCase()}.`);
    }
  }

  lineWith(id: number): BudgetLine {
    const line = this.#lines.find((candidate) => candidate.id === id);
    if (!line) {
      throw new BusinessRuleError("unknown_budget_line", `Grant ${this.code} has no budget line ${id}.`);
    }
    return line;
  }

  #replace(id: number, changes: { spent: number; isThresholdReported: boolean }): void {
    const index = this.#lines.findIndex((line) => line.id === id);
    this.#lines.splice(index, 1, this.lineWith(id).with(changes));
  }

  #about(now: Date): Omit<GrantEvent, "type"> {
    return { occurredAt: now, grantId: this.id, grantCode: this.code };
  }
}
