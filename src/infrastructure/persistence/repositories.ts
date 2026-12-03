import { and, asc, desc, eq, gte, inArray, lt, lte, or, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  ExpenseFilter,
  ExpenseRepository,
  GrantFilter,
  GrantRepository,
  ReportFilter,
  ReportRepository,
  Repositories,
  TrancheFilter,
  TrancheRepository,
} from "../../application/repositories.js";
import { Category, Funder } from "../../domain/catalog/catalog-item.js";
import type { DateOnly } from "../../domain/common/dates.js";
import type { Expense } from "../../domain/grants/expense.js";
import type { GrantReport } from "../../domain/grants/grant-report.js";
import type { Grant, GrantStatus } from "../../domain/grants/grant.js";
import type { SpendingFact } from "../../domain/grants/spending.js";
import type { Tranche } from "../../domain/grants/tranche.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import { SqliteCatalogRepository } from "./catalog-repository.js";
import {
  categoryMapping,
  expenseMapping,
  funderMapping,
  grantMapping,
  reportMapping,
  restoreExpense,
  restoreGrant,
  restoreReport,
  restoreTranche,
  trancheMapping,
} from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { budgetLines, categories, expenses, funders, grantReports, grants, trancheConditions, tranches } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

export class SqliteGrantRepository extends Repository<Grant> implements GrantRepository {
  protected readonly mapping = grantMapping;

  get(id: number): Grant | undefined {
    return this.#find(eq(grants.id, id))[0];
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, grants, eq(grants.code, code)) > 0;
  }

  withStatus(...statuses: GrantStatus[]): Grant[] {
    return this.#find(inArray(grants.status, statuses));
  }

  endingBetween(from: DateOnly, to: DateOnly): Grant[] {
    return this.#find(and(eq(grants.status, "Active"), eq(grants.isEndReported, false), gte(grants.endsOn, from), lte(grants.endsOn, to)));
  }

  list(filter: GrantFilter): Paged<Grant> {
    const g = grants;
    const condition = allOf([
      filter.search ? or(contains(g.code, filter.search), contains(g.title, filter.search)) : undefined,
      filter.funderId === undefined ? undefined : eq(g.funderId, filter.funderId),
      filter.status === undefined ? undefined : eq(g.status, filter.status),
      filter.runsOn === undefined ? undefined : and(lte(g.startsOn, filter.runsOn), gte(g.endsOn, filter.runsOn)),
      filter.endsBy === undefined ? undefined : lte(g.endsOn, filter.endsBy),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(g).where(condition).orderBy(asc(g.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, g, condition));
  }

  #find(condition: SQL | undefined): Grant[] {
    return this.#restore(this.db.select().from(grants).where(condition).orderBy(asc(grants.id)).all());
  }

  #restore(rows: readonly (typeof grants.$inferSelect)[]): Grant[] {
    const b = budgetLines;
    const ids = rows.map((row) => row.id);
    const lines = groupBy(this.db.select().from(b).where(inArray(b.grantId, ids)).orderBy(asc(b.id)).all(), (row) => row.grantId);
    return rows.map((row) => this.loaded(row.id, () => restoreGrant(row, lines.get(row.id) ?? [])));
  }
}

export class SqliteExpenseRepository extends Repository<Expense> implements ExpenseRepository {
  protected readonly mapping = expenseMapping;

  get(id: number): Expense | undefined {
    return this.#restore(this.db.select().from(expenses).where(eq(expenses.id, id)).all())[0];
  }

  count(): number {
    return countRows(this.db, expenses, undefined);
  }

  list(filter: ExpenseFilter): Paged<Expense> {
    const e = expenses;
    const condition = allOf([
      filter.search
        ? or(contains(e.number, filter.search), contains(e.description, filter.search), contains(e.reference, filter.search))
        : undefined,
      filter.grantId === undefined ? undefined : eq(e.grantId, filter.grantId),
      filter.budgetLineId === undefined ? undefined : eq(e.budgetLineId, filter.budgetLineId),
      filter.status === undefined ? undefined : eq(e.status, filter.status),
      filter.from === undefined ? undefined : gte(e.spentOn, filter.from),
      filter.to === undefined ? undefined : lte(e.spentOn, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(e).where(condition).orderBy(desc(e.spentOn), desc(e.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, e, condition));
  }

  facts(from: DateOnly, to: DateOnly, grantId: number | undefined): SpendingFact[] {
    const [e, b] = [expenses, budgetLines];
    return this.db
      .select({ categoryId: b.categoryId, spentOn: e.spentOn, amount: e.amount })
      .from(e)
      .innerJoin(b, eq(b.id, e.budgetLineId))
      .where(
        allOf([
          eq(e.status, "Recorded"),
          gte(e.spentOn, from),
          lte(e.spentOn, to),
          grantId === undefined ? undefined : eq(e.grantId, grantId),
        ]),
      )
      .all();
  }

  #restore(rows: readonly (typeof expenses.$inferSelect)[]): Expense[] {
    return rows.map((row) => this.loaded(row.id, () => restoreExpense(row)));
  }
}

export class SqliteTrancheRepository extends Repository<Tranche> implements TrancheRepository {
  protected readonly mapping = trancheMapping;

  get(id: number): Tranche | undefined {
    return this.#restore(this.db.select().from(tranches).where(eq(tranches.id, id)).all())[0];
  }

  ofGrant(grantId: number): Tranche[] {
    return this.#restore(this.db.select().from(tranches).where(eq(tranches.grantId, grantId)).orderBy(asc(tranches.sequence)).all());
  }

  list(filter: TrancheFilter): Paged<Tranche> {
    const t = tranches;
    const condition = allOf([
      filter.grantId === undefined ? undefined : eq(t.grantId, filter.grantId),
      filter.status === undefined ? undefined : eq(t.status, filter.status),
      filter.dueBy === undefined ? undefined : lte(t.dueOn, filter.dueBy),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(t).where(condition).orderBy(asc(t.dueOn), asc(t.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, t, condition));
  }

  #restore(rows: readonly (typeof tranches.$inferSelect)[]): Tranche[] {
    const c = trancheConditions;
    const ids = rows.map((row) => row.id);
    const conditions = groupBy(this.db.select().from(c).where(inArray(c.trancheId, ids)).orderBy(asc(c.id)).all(), (row) => row.trancheId);
    return rows.map((row) => this.loaded(row.id, () => restoreTranche(row, conditions.get(row.id) ?? [])));
  }
}

export class SqliteReportRepository extends Repository<GrantReport> implements ReportRepository {
  protected readonly mapping = reportMapping;

  get(id: number): GrantReport | undefined {
    return this.#find(eq(grantReports.id, id))[0];
  }

  ofGrant(grantId: number): GrantReport[] {
    return this.#find(eq(grantReports.grantId, grantId));
  }

  pendingBefore(date: DateOnly): GrantReport[] {
    const active = this.db.select({ id: grants.id }).from(grants).where(eq(grants.status, "Active"));
    return this.#find(and(eq(grantReports.status, "Pending"), lt(grantReports.dueOn, date), inArray(grantReports.grantId, active)));
  }

  list(filter: ReportFilter): Paged<GrantReport> {
    const r = grantReports;
    const condition = allOf([
      filter.grantId === undefined ? undefined : eq(r.grantId, filter.grantId),
      filter.status === undefined ? undefined : eq(r.status, filter.status),
      filter.dueBy === undefined ? undefined : lte(r.dueOn, filter.dueBy),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(r).where(condition).orderBy(asc(r.dueOn), asc(r.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, r, condition));
  }

  #find(condition: SQL | undefined): GrantReport[] {
    return this.#restore(this.db.select().from(grantReports).where(condition).orderBy(asc(grantReports.dueOn), asc(grantReports.id)).all());
  }

  #restore(rows: readonly (typeof grantReports.$inferSelect)[]): GrantReport[] {
    return rows.map((row) => this.loaded(row.id, () => restoreReport(row)));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    funders: new SqliteCatalogRepository(context, funderMapping, funders, Funder),
    categories: new SqliteCatalogRepository(context, categoryMapping, categories, Category),
    grants: new SqliteGrantRepository(context),
    expenses: new SqliteExpenseRepository(context),
    tranches: new SqliteTrancheRepository(context),
    reports: new SqliteReportRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
