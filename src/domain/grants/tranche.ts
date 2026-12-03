import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { Grant } from "./grant.js";

export const TrancheStatuses = ["Planned", "Released", "Cancelled"] as const;
export type TrancheStatus = (typeof TrancheStatuses)[number];

export interface TrancheState {
  id: number;
  version: number;
  grantId: number;
  /** Its place among the tranches of the grant. */
  sequence: number;
  amount: number;
  dueOn: DateOnly;
  status: TrancheStatus;
  releasedOn: DateOnly | null;
  releasedBy: string | null;
  cancelReason: string | null;
}

export interface ConditionState {
  text: string;
  metOn: DateOnly | null;
  metBy: string | null;
}

export class Condition extends Entity {
  readonly state: Readonly<ConditionState>;

  constructor(id: number, state: ConditionState) {
    super(id);
    this.state = state;
  }
}

export interface TrancheReleased extends DomainEvent {
  readonly type: "TrancheReleased";
  readonly trancheId: number;
  readonly grantId: number;
  readonly grantCode: string;
  readonly amount: number;
  /** What was received from the grant, with this tranche. */
  readonly received: number;
}

/** A part of the grant that the funder pays at once. */
export class Tranche extends AggregateRoot {
  static readonly ConditionMaxLength = 300;
  static readonly MaxConditions = 50;
  static readonly Transitions = new StatusTransitions<TrancheStatus>("Tranche", TrancheStatuses).allow("Planned", "Released", "Cancelled");

  readonly state: Readonly<TrancheState>;
  readonly #state: TrancheState;
  readonly #conditions: Condition[];

  private constructor(state: TrancheState, conditions: readonly Condition[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#conditions = [...conditions];
  }

  static plan(sequence: number, grant: Grant, amount: number, dueOn: DateOnly, conditions: readonly string[]): Tranche {
    grant.ensureOpen();
    const tranche = new Tranche(
      {
        id: 0,
        version: 0,
        grantId: grant.id,
        sequence,
        amount: 0,
        dueOn,
        status: "Planned",
        releasedOn: null,
        releasedBy: null,
        cancelReason: null,
      },
      [],
    );
    tranche.change(amount, dueOn, grant);
    conditions.forEach((text) => tranche.addCondition(text));
    return tranche;
  }

  static restore(state: TrancheState, conditions: readonly Condition[]): Tranche {
    return new Tranche(state, conditions);
  }

  get conditions(): readonly Condition[] {
    return this.#conditions;
  }

  change(amount: number, dueOn: DateOnly, grant: Grant): void {
    this.#ensurePlanned();
    this.#state.amount = Guard.range(amount, "Amount", 0.01, grant.state.total);
    this.#state.dueOn = dueOn;
  }

  addCondition(text: string): void {
    this.#ensurePlanned();
    if (this.#conditions.length >= Tranche.MaxConditions) {
      throw new BusinessRuleError("too_many_conditions", `A tranche has at most ${Tranche.MaxConditions} conditions.`);
    }
    this.#conditions.push(new Condition(0, { text: Guard.text(text, "Condition", Tranche.ConditionMaxLength), metOn: null, metBy: null }));
  }

  removeCondition(id: number): void {
    this.#ensurePlanned();
    this.#conditions.splice(this.#indexOf(id), 1);
  }

  /** Marks a condition as met, or as open again when nobody met it. */
  markCondition(id: number, metBy: string | null, now: Date): void {
    this.#ensurePlanned();
    const index = this.#indexOf(id);
    const text = this.#conditions[index]?.state.text ?? "";
    this.#conditions.splice(index, 1, new Condition(id, { text, metOn: metBy === null ? null : dateOf(now), metBy }));
  }

  release(grant: Grant, actor: string, now: Date): void {
    Tranche.Transitions.ensureCanTransition(this.#state.status, "Released");
    const open = this.#conditions.filter((condition) => condition.state.metOn === null);
    if (open.length > 0) {
      throw new BusinessRuleError("conditions_open", `These conditions aren't met: ${open.map((c) => c.state.text).join("; ")}.`);
    }
    const { amount } = this.#state;
    grant.receive(amount);
    Object.assign(this.#state, { status: "Released", releasedOn: dateOf(now), releasedBy: actor });
    const { received } = grant.state;
    this.raise((): TrancheReleased => ({
      type: "TrancheReleased",
      occurredAt: now,
      trancheId: this.id,
      grantId: grant.id,
      grantCode: grant.code,
      amount,
      received,
    }));
  }

  cancel(reason: string): void {
    const cancelReason = Guard.text(reason, "Reason", Tranche.ConditionMaxLength);
    Tranche.Transitions.ensureCanTransition(this.#state.status, "Cancelled");
    Object.assign(this.#state, { status: "Cancelled", cancelReason });
  }

  #ensurePlanned(): void {
    if (this.#state.status !== "Planned") {
      throw new BusinessRuleError("tranche_finished", `The tranche is ${this.#state.status.toLowerCase()}, so it can't change.`);
    }
  }

  #indexOf(conditionId: number): number {
    const index = this.#conditions.findIndex((condition) => condition.id === conditionId);
    if (index < 0) {
      throw new BusinessRuleError("unknown_condition", `The tranche has no condition ${conditionId}.`);
    }
    return index;
  }
}
