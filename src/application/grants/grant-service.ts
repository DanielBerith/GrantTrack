import { z } from "zod";
import type { Funder } from "../../domain/catalog/catalog-item.js";
import { dateOf } from "../../domain/common/dates.js";
import { grantSummary, type GrantSummary, type LineSummary } from "../../domain/grants/grant-summary.js";
import { Grant, GrantStatuses, type GrantState } from "../../domain/grants/grant.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import {
  checkDateRange,
  code,
  date,
  id,
  list,
  number,
  object,
  optionalText,
  pagingShape,
  parse,
  query,
  text,
} from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";

const money = number({ min: 0, max: Grant.MaxAmount, decimals: 2 });

const details = {
  title: text(Grant.TitleMaxLength),
  funderId: id(),
  total: money,
  startsOn: date(),
  endsOn: date(),
  variancePercent: number({ between: [0, 100], decimals: 2 }).default(10),
  thresholdPercent: number({ between: [1, 100], decimals: 2 }).default(80),
  budget: list(object({ categoryId: id(), amount: money }), { max: 100, noun: "budget lines" })
    .refine((items) => new Set(items.map((item) => item?.categoryId)).size === items.length, "Must have one line per category.")
    .default([]),
};

const updateRequest = object(details).superRefine((value, ctx) => checkDateRange(value.startsOn, value.endsOn, ctx, "endsOn", "startsOn"));

const createRequest = object({ code: code(Grant.CodeMaxLength), ...details }).superRefine((value, ctx) =>
  checkDateRange(value.startsOn, value.endsOn, ctx, "endsOn", "startsOn"),
);

const closeRequest = object({ note: optionalText(Grant.NoteMaxLength) });

const extendRequest = object({ endsOn: date() });

const grantQuery = z.object({
  search: query.text(),
  funderId: query.id(),
  status: query.oneOf(GrantStatuses),
  runsOn: query.date(),
  endsBy: query.date(),
  ...pagingShape,
});

type GrantRequest = z.output<typeof updateRequest>;

export interface GrantDto extends Omit<GrantState, "version"> {
  funderCode: string;
  spent: number;
}

export interface GrantDetailsDto extends GrantDto {
  budget: { id: number; categoryId: number; categoryCode: string; amount: number; spent: number }[];
}

export interface GrantSummaryDto extends Omit<GrantSummary, "lines"> {
  code: string;
  title: string;
  lines: (LineSummary & { categoryCode: string })[];
  openReports: number;
  overdueReports: number;
  plannedTranches: number;
}

export class GrantService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<GrantDto> {
    const filter = parse(grantQuery, input);
    return this.#uow.read((tx) => mapPage(tx.grants.list(filter), (grant) => grantDto(tx, grant)));
  }

  get(id: number): GrantDetailsDto {
    return this.#uow.read((tx) => detailsDto(tx, grantWith(tx, id)));
  }

  /** The budget, what was spent and received, and what is still expected. */
  summary(id: number): GrantSummaryDto {
    return this.#uow.read((tx) => {
      const grant = grantWith(tx, id);
      const { lines, ...summary } = grantSummary(grant, dateOf(tx.now));
      const reports = tx.reports.ofGrant(id).map((report) => report.state.status);
      return {
        code: grant.code,
        title: grant.state.title,
        ...summary,
        lines: lines.map((line) => ({ ...line, categoryCode: tx.categories.get(line.categoryId)?.code ?? "" })),
        openReports: reports.filter((status) => status !== "Submitted").length,
        overdueReports: reports.filter((status) => status === "Overdue").length,
        plannedTranches: tx.tranches.ofGrant(id).filter((tranche) => tranche.state.status === "Planned").length,
      };
    });
  }

  create(actor: string, input: unknown): Promise<GrantDetailsDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const grant = Grant.draft(request.code, request, choices(tx, request), request.budget);
      if (tx.grants.codeTaken(grant.code)) {
        throw new ConflictError(`Grant code ${grant.code} is already in use.`);
      }
      tx.grants.add(grant);
      tx.save();
      return detailsDto(tx, grant);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<GrantDetailsDto> {
    const request = parse(updateRequest, input);
    return this.#change(actor, id, (grant, tx) => grant.update(request, choices(tx, request, grant), request.budget));
  }

  activate(actor: string, id: number): Promise<GrantDetailsDto> {
    return this.#change(actor, id, (grant) => grant.activate());
  }

  cancel(actor: string, id: number): Promise<GrantDetailsDto> {
    return this.#change(actor, id, (grant) => grant.cancel());
  }

  extend(actor: string, id: number, input: unknown): Promise<GrantDetailsDto> {
    const { endsOn } = parse(extendRequest, input);
    return this.#change(actor, id, (grant) => grant.extend(endsOn));
  }

  close(actor: string, id: number, input: unknown): Promise<GrantDetailsDto> {
    const { note } = parse(closeRequest, input);
    return this.#change(actor, id, (grant, tx) => {
      const reports = tx.reports.ofGrant(id).filter((report) => report.state.status !== "Submitted").length;
      const tranches = tx.tranches.ofGrant(id).filter((tranche) => tranche.state.status === "Planned").length;
      grant.close({ reports, tranches }, note, tx.now);
    });
  }

  #change(actor: string, id: number, change: (grant: Grant, tx: Tx) => void): Promise<GrantDetailsDto> {
    return this.#uow.write(actor, (tx) => {
      const grant = grantWith(tx, id);
      change(grant, tx);
      tx.save();
      return detailsDto(tx, grant);
    });
  }
}

/** The funder of a request. Inactive funders and categories can only stay as they are. */
function choices(tx: Tx, request: GrantRequest, grant?: Grant): Funder {
  const funder = found(tx.funders.get(request.funderId), "Funder", request.funderId);
  if (funder.id !== grant?.state.funderId) {
    funder.ensureActive();
  }
  for (const { categoryId } of request.budget) {
    const category = found(tx.categories.get(categoryId), "Category", categoryId);
    if (!grant?.lines.some((line) => line.state.categoryId === categoryId)) {
      category.ensureActive();
    }
  }
  return funder;
}

export function grantWith(tx: Tx, id: number): Grant {
  return found(tx.grants.get(id), "Grant", id);
}

function grantDto(tx: Tx, grant: Grant): GrantDto {
  const { version: _version, ...state } = grant.state;
  return { ...state, id: grant.id, funderCode: tx.funders.get(state.funderId)?.code ?? "", spent: grant.spent };
}

function detailsDto(tx: Tx, grant: Grant): GrantDetailsDto {
  const budget = grant.lines.map(({ id, state: { categoryId, amount, spent } }) => ({
    id,
    categoryId,
    categoryCode: tx.categories.get(categoryId)?.code ?? "",
    amount,
    spent,
  }));
  return { ...grantDto(tx, grant), budget };
}
