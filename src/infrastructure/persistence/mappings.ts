import type { CatalogItem, Category, Funder } from "../../domain/catalog/catalog-item.js";
import { BudgetLine } from "../../domain/grants/budget-line.js";
import { Expense, type ExpenseStatus } from "../../domain/grants/expense.js";
import { GrantReport, type ReportStatus } from "../../domain/grants/grant-report.js";
import { Grant, type GrantStatus } from "../../domain/grants/grant.js";
import { Condition, Tranche, type TrancheStatus } from "../../domain/grants/tranche.js";
import type { AggregateMapping, ChildMapping, VersionedTable } from "./change-tracker.js";
import { budgetLines, categories, expenses, funders, grantReports, grants, trancheConditions, tranches } from "./schema.js";

type Stored = CatalogItem | Grant | Expense | Tranche | GrantReport;

function mapping<A extends Stored>(
  entityType: string,
  table: VersionedTable,
  children: readonly ChildMapping<A>[] = [],
): AggregateMapping<A> {
  return {
    entityType,
    table,
    row: ({ state }) => {
      const { id: _id, version: _version, ...row } = state;
      return row;
    },
    children,
  };
}

export const funderMapping = mapping<Funder>("Funder", funders);
export const categoryMapping = mapping<Category>("Category", categories);
export const expenseMapping = mapping<Expense>("Expense", expenses);
export const reportMapping = mapping<GrantReport>("GrantReport", grantReports);

export const grantMapping = mapping<Grant>("Grant", grants, [
  {
    entityType: "BudgetLine",
    table: budgetLines,
    rows: (grant) => grant.lines.map((line) => ({ entity: line, row: { grantId: grant.id, ...line.state } })),
  },
]);

export const trancheMapping = mapping<Tranche>("Tranche", tranches, [
  {
    entityType: "Condition",
    table: trancheConditions,
    rows: (tranche) => tranche.conditions.map((condition) => ({ entity: condition, row: { trancheId: tranche.id, ...condition.state } })),
  },
]);

export function restoreGrant(row: typeof grants.$inferSelect, lines: readonly (typeof budgetLines.$inferSelect)[]): Grant {
  return Grant.restore(
    { ...row, status: row.status as GrantStatus },
    lines.map(({ id, grantId: _grant, ...line }) => new BudgetLine(id, line)),
  );
}

export function restoreExpense(row: typeof expenses.$inferSelect): Expense {
  return Expense.restore({ ...row, status: row.status as ExpenseStatus });
}

export function restoreTranche(row: typeof tranches.$inferSelect, conditions: readonly (typeof trancheConditions.$inferSelect)[]): Tranche {
  return Tranche.restore(
    { ...row, status: row.status as TrancheStatus },
    conditions.map(({ id, trancheId: _tranche, ...condition }) => new Condition(id, condition)),
  );
}

export function restoreReport(row: typeof grantReports.$inferSelect): GrantReport {
  return GrantReport.restore({ ...row, status: row.status as ReportStatus });
}
