import { z } from "zod";
import { addDays, dateOf } from "../../domain/common/dates.js";
import { agendaOf, AgendaKinds, type AgendaItem } from "../../domain/grants/agenda.js";
import { funderSummaries, type FunderSummary } from "../../domain/grants/grant-summary.js";
import { Grant } from "../../domain/grants/grant.js";
import { spendingPerCategory, spendingPerMonth, type MonthlySpending } from "../../domain/grants/spending.js";
import { pageOf, type Paged } from "../common/paging.js";
import { periodOf, periodQuery, type Period } from "../common/period.js";
import { pagingShape, parse, query } from "../common/validation.js";
import type { AppUnitOfWork } from "../repositories.js";

const agendaQuery = z.object({ kind: query.oneOf(AgendaKinds), days: query.integer(0, 3_650), ...pagingShape });

const spendingQuery = z.object({ grantId: query.id() });

export interface DailyCheckDto {
  overdueReports: { id: number; title: string; dueOn: string }[];
  endingGrants: { id: number; code: string; endsOn: string }[];
}

export interface SpendingDto extends Period {
  months: MonthlySpending[];
  categories: { categoryId: number; categoryCode: string; amount: number }[];
}

/** Everything that looks at more than one grant. */
export class OverviewService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  /** The daily check: flags overdue reports and announces grants that end soon. Running it again finds nothing new. */
  dailyCheck(actor: string): Promise<DailyCheckDto> {
    return this.#uow.write(actor, (tx) => {
      const today = dateOf(tx.now);
      const reports = tx.reports.pendingBefore(today);
      const grants = tx.grants.endingBetween(today, addDays(today, Grant.NoticeDays));
      reports.forEach((report) => report.flagOverdue(tx.now));
      grants.forEach((grant) => grant.reportEnd(tx.now));
      return {
        overdueReports: reports.map(({ id, state: { title, dueOn } }) => ({ id, title, dueOn })),
        endingGrants: grants.map(({ id, code, state: { endsOn } }) => ({ id, code, endsOn })),
      };
    });
  }

  /** What has to happen for the active grants, by default in the next 90 days. */
  agenda(input: unknown): Paged<AgendaItem> {
    const { kind, days = 90, ...page } = parse(agendaQuery, input);
    return this.#uow.read((tx) => {
      const today = dateOf(tx.now);
      const items = tx.grants
        .withStatus("Active")
        .flatMap((grant) => agendaOf(grant, tx.reports.ofGrant(grant.id), tx.tranches.ofGrant(grant.id), today))
        .filter((item) => item.daysLeft <= days && (kind === undefined || item.kind === kind))
        .toSorted((a, b) => a.daysLeft - b.daysLeft || a.grantCode.localeCompare(b.grantCode));
      return pageOf(items, page);
    });
  }

  /** What every funder gives, for grants that were active at some time. */
  funders(): (FunderSummary & { funderCode: string })[] {
    return this.#uow.read((tx) =>
      funderSummaries(tx.grants.withStatus("Active", "Closed")).map((line) => ({
        ...line,
        funderCode: tx.funders.get(line.funderId)?.code ?? "",
      })),
    );
  }

  /** Expenses per month and category, for one grant or all of them. */
  spending(input: unknown): SpendingDto {
    const { grantId } = parse(spendingQuery, input);
    const request = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      const period = periodOf(request, tx.now);
      const facts = tx.expenses.facts(period.from, period.to, grantId);
      return {
        ...period,
        months: spendingPerMonth(facts, period.from, period.to),
        categories: spendingPerCategory(facts).map((line) => ({ ...line, categoryCode: tx.categories.get(line.categoryId)?.code ?? "" })),
      };
    });
  }
}
