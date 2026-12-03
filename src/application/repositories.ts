import type { CatalogItem, Category, Funder } from "../domain/catalog/catalog-item.js";
import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { Expense, ExpenseStatus } from "../domain/grants/expense.js";
import type { GrantReport, ReportStatus } from "../domain/grants/grant-report.js";
import type { Grant, GrantStatus } from "../domain/grants/grant.js";
import type { SpendingFact } from "../domain/grants/spending.js";
import type { Tranche, TrancheStatus } from "../domain/grants/tranche.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { Transaction, UnitOfWork } from "./common/ports.js";

export interface CatalogFilter extends PageRequest {
  search?: string | undefined;
  isActive?: boolean | undefined;
}

export interface CatalogRepository<I extends CatalogItem> {
  get(id: number): I | undefined;
  codeTaken(code: string): boolean;
  list(filter: CatalogFilter): Paged<I>;
  add(item: I): I;
}

export interface GrantFilter extends PageRequest {
  search?: string | undefined;
  funderId?: number | undefined;
  status?: GrantStatus | undefined;
  /** Only grants that run on this date. */
  runsOn?: DateOnly | undefined;
  endsBy?: DateOnly | undefined;
}

export interface GrantRepository {
  get(id: number): Grant | undefined;
  codeTaken(code: string): boolean;
  withStatus(...statuses: GrantStatus[]): Grant[];
  /** Active grants that end in a period and weren't announced. */
  endingBetween(from: DateOnly, to: DateOnly): Grant[];
  list(filter: GrantFilter): Paged<Grant>;
  add(grant: Grant): Grant;
}

export interface ExpenseFilter extends PageRequest {
  search?: string | undefined;
  grantId?: number | undefined;
  budgetLineId?: number | undefined;
  status?: ExpenseStatus | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface ExpenseRepository {
  get(id: number): Expense | undefined;
  count(): number;
  list(filter: ExpenseFilter): Paged<Expense>;
  /** Expenses that count, for one grant or all of them. */
  facts(from: DateOnly, to: DateOnly, grantId: number | undefined): SpendingFact[];
  add(expense: Expense): Expense;
}

export interface TrancheFilter extends PageRequest {
  grantId?: number | undefined;
  status?: TrancheStatus | undefined;
  dueBy?: DateOnly | undefined;
}

export interface TrancheRepository {
  get(id: number): Tranche | undefined;
  ofGrant(grantId: number): Tranche[];
  list(filter: TrancheFilter): Paged<Tranche>;
  add(tranche: Tranche): Tranche;
}

export interface ReportFilter extends PageRequest {
  grantId?: number | undefined;
  status?: ReportStatus | undefined;
  dueBy?: DateOnly | undefined;
}

export interface ReportRepository {
  get(id: number): GrantReport | undefined;
  ofGrant(grantId: number): GrantReport[];
  /** Pending reports of active grants that were due before a date. */
  pendingBefore(date: DateOnly): GrantReport[];
  list(filter: ReportFilter): Paged<GrantReport>;
  add(report: GrantReport): GrantReport;
}

export interface Repositories extends AuditRepositories {
  funders: CatalogRepository<Funder>;
  categories: CatalogRepository<Category>;
  grants: GrantRepository;
  expenses: ExpenseRepository;
  tranches: TrancheRepository;
  reports: ReportRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;
export type Tx = Transaction<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}
