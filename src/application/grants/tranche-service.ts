import { z } from "zod";
import { Grant } from "../../domain/grants/grant.js";
import { Tranche, TrancheStatuses, type ConditionState, type TrancheState } from "../../domain/grants/tranche.js";
import { mapPage, type Paged } from "../common/paging.js";
import { date, list, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { grantWith } from "./grant-service.js";

const details = { amount: number({ min: 0, max: Grant.MaxAmount, decimals: 2 }), dueOn: date() };

const planRequest = object({
  ...details,
  conditions: list(text(Tranche.ConditionMaxLength), { max: Tranche.MaxConditions, noun: "conditions" }).default([]),
});

const changeRequest = object(details);

const conditionRequest = object({ text: text(Tranche.ConditionMaxLength) });

const cancelRequest = object({ reason: text(Tranche.ConditionMaxLength) });

const trancheQuery = z.object({
  grantId: query.id(),
  status: query.oneOf(TrancheStatuses),
  dueBy: query.date(),
  ...pagingShape,
});

export interface TrancheDto extends Omit<TrancheState, "version"> {
  grantCode: string;
  conditions: (ConditionState & { id: number })[];
  /** Whether every condition is met, so it can be released. */
  isReady: boolean;
}

export class TrancheService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<TrancheDto> {
    const filter = parse(trancheQuery, input);
    return this.#uow.read((tx) => mapPage(tx.tranches.list(filter), (tranche) => trancheDto(tx, tranche)));
  }

  get(id: number): TrancheDto {
    return this.#uow.read((tx) => trancheDto(tx, found(tx.tranches.get(id), "Tranche", id)));
  }

  plan(actor: string, grantId: number, input: unknown): Promise<TrancheDto> {
    const { amount, dueOn, conditions } = parse(planRequest, input);
    return this.#uow.write(actor, (tx) => {
      const sequence = tx.tranches.ofGrant(grantId).length + 1;
      const tranche = tx.tranches.add(Tranche.plan(sequence, grantWith(tx, grantId), amount, dueOn, conditions));
      tx.save();
      return trancheDto(tx, tranche);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<TrancheDto> {
    const { amount, dueOn } = parse(changeRequest, input);
    return this.#change(actor, id, (tranche, tx) => tranche.change(amount, dueOn, grantWith(tx, tranche.state.grantId)));
  }

  addCondition(actor: string, id: number, input: unknown): Promise<TrancheDto> {
    const condition = parse(conditionRequest, input);
    return this.#change(actor, id, (tranche) => tranche.addCondition(condition.text));
  }

  removeCondition(actor: string, id: number, conditionId: number): Promise<TrancheDto> {
    return this.#change(actor, id, (tranche) => tranche.removeCondition(conditionId));
  }

  markCondition(actor: string, id: number, conditionId: number, isMet: boolean): Promise<TrancheDto> {
    return this.#change(actor, id, (tranche, tx) => tranche.markCondition(conditionId, isMet ? tx.actor : null, tx.now));
  }

  /** Records that the funder paid. */
  release(actor: string, id: number): Promise<TrancheDto> {
    return this.#change(actor, id, (tranche, tx) => tranche.release(grantWith(tx, tranche.state.grantId), tx.actor, tx.now));
  }

  cancel(actor: string, id: number, input: unknown): Promise<TrancheDto> {
    const { reason } = parse(cancelRequest, input);
    return this.#change(actor, id, (tranche) => tranche.cancel(reason));
  }

  #change(actor: string, id: number, change: (tranche: Tranche, tx: Tx) => void): Promise<TrancheDto> {
    return this.#uow.write(actor, (tx) => {
      const tranche = found(tx.tranches.get(id), "Tranche", id);
      change(tranche, tx);
      tx.save();
      return trancheDto(tx, tranche);
    });
  }
}

function trancheDto(tx: Tx, tranche: Tranche): TrancheDto {
  const { version: _version, ...state } = tranche.state;
  return {
    ...state,
    id: tranche.id,
    grantCode: grantWith(tx, state.grantId).code,
    conditions: tranche.conditions.map(({ id, state: condition }) => ({ id, ...condition })),
    isReady: state.status === "Planned" && tranche.conditions.every((condition) => condition.state.metOn !== null),
  };
}
