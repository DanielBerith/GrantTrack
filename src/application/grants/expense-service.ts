import { z } from "zod";
import { Expense, ExpenseStatuses, type ExpenseDetails, type ExpenseState } from "../../domain/grants/expense.js";
import { toCsv, type CsvColumns } from "../common/csv.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, date, id, list, number, object, optionalText, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { grantWith } from "./grant-service.js";

const expenseRequest = object({
  budgetLineId: id(),
  spentOn: date(),
  amount: number({ min: 0, max: Expense.MaxAmount, decimals: 2 }),
  description: text(Expense.DescriptionMaxLength),
  reference: optionalText(Expense.ReferenceMaxLength),
});

const batchRequest = object({
  expenses: list(expenseRequest, { min: 1, max: 500, minMessage: "Give at least one expense.", noun: "expenses" }),
});

const voidRequest = object({ reason: text(Expense.DescriptionMaxLength) });

const expenseQuery = z
  .object({
    search: query.text(),
    grantId: query.id(),
    budgetLineId: query.id(),
    status: query.oneOf(ExpenseStatuses),
    from: query.date(),
    to: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface ExpenseDto extends Omit<ExpenseState, "version"> {
  grantCode: string;
  categoryCode: string;
}

const csvColumns: CsvColumns<ExpenseDto> = {
  Number: (expense) => expense.number,
  Grant: (expense) => expense.grantCode,
  Category: (expense) => expense.categoryCode,
  Date: (expense) => expense.spentOn,
  Amount: (expense) => expense.amount,
  Description: (expense) => expense.description,
  Reference: (expense) => expense.reference,
  Status: (expense) => expense.status,
};

const MaxExported = 10_000;

export class ExpenseService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ExpenseDto> {
    const filter = parse(expenseQuery, input);
    return this.#uow.read((tx) => mapPage(tx.expenses.list(filter), (expense) => expenseDto(tx, expense)));
  }

  /** The expenses of a list as CSV, without pages. */
  export(input: unknown): string {
    const filter = parse(expenseQuery, input);
    return this.#uow.read((tx) => {
      const { items } = tx.expenses.list({ ...filter, page: 1, pageSize: MaxExported });
      const rows = items.map((expense) => expenseDto(tx, expense));
      return toCsv(csvColumns, rows);
    });
  }

  get(id: number): ExpenseDto {
    return this.#uow.read((tx) => expenseDto(tx, found(tx.expenses.get(id), "Expense", id)));
  }

  record(actor: string, grantId: number, input: unknown): Promise<ExpenseDto> {
    const request = parse(expenseRequest, input);
    return this.#uow.write(actor, (tx) => expenseDto(tx, recordExpense(tx, grantId, request)));
  }

  /** Records expenses from the accounts, or none of them when one is rejected. */
  recordBatch(actor: string, grantId: number, input: unknown): Promise<ExpenseDto[]> {
    const { expenses } = parse(batchRequest, input);
    return this.#uow.write(actor, (tx) => expenses.map((request) => expenseDto(tx, recordExpense(tx, grantId, request))));
  }

  /** Takes an expense back, so its money can be spent again. */
  void(actor: string, id: number, input: unknown): Promise<ExpenseDto> {
    const { reason } = parse(voidRequest, input);
    return this.#uow.write(actor, (tx) => {
      const expense = found(tx.expenses.get(id), "Expense", id);
      const { grantId, budgetLineId, amount } = expense.state;
      expense.void(reason, tx.actor, tx.now);
      grantWith(tx, grantId).takeBack(budgetLineId, amount);
      return expenseDto(tx, expense);
    });
  }
}

function recordExpense(tx: Tx, grantId: number, details: ExpenseDetails): Expense {
  const expense = Expense.record(tx.expenses.count() + 1, grantId, details, tx.actor, tx.now);
  grantWith(tx, grantId).spend(details.budgetLineId, details.amount, details.spentOn, tx.now);
  tx.expenses.add(expense);
  tx.save();
  return expense;
}

function expenseDto(tx: Tx, expense: Expense): ExpenseDto {
  const { version: _version, ...state } = expense.state;
  const grant = grantWith(tx, state.grantId);
  const { categoryId } = grant.lineWith(state.budgetLineId).state;
  return { ...state, id: expense.id, grantCode: grant.code, categoryCode: tx.categories.get(categoryId)?.code ?? "" };
}
