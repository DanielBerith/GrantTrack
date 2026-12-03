import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { startApp, Today, type TestApp } from "../support/harness.js";

describe("expenses", () => {
  let t: TestApp;
  let grantId: number;
  const [staff, travel] = [1, 2];

  beforeEach(async () => {
    t = await startApp();
    grantId = (await t.api.active()).id;
  });

  afterEach(async () => {
    await t.close();
  });

  it("are recorded against a budget line", async () => {
    const response = await t.api.postExpense(grantId, staff, 120.5, { reference: "Invoice 77" });
    const expense = created(response);
    expect(response.location).toBe(`/api/expenses/${expense.id}`);
    expect(expense).toMatchObject({
      number: "EXP-000001",
      grantCode: "GR-1",
      categoryCode: "STAFF",
      amount: 120.5,
      reference: "Invoice 77",
      status: "Recorded",
      recordedOn: Today,
      recordedBy: "user1",
    });
    expect(await t.client.getOk(`/api/expenses/${expense.id}`)).toEqual(expense);
    expect((await t.api.get(grantId)).budget[0].spent).toBe(120.5);
  });

  it("are rejected outside the dates of the grant and over the variance", async () => {
    const rejected = async (amount: number, overrides = {}) => problem(await t.api.postExpense(grantId, travel, amount, overrides), 422);
    expect(await rejected(10, { spentOn: "2025-12-31" })).toMatchObject({
      code: "outside_grant_dates",
      detail: "The grant runs from 2026-01-01 to 2026-12-31, so it doesn't cover 2025-12-31.",
    });
    expect((await rejected(440.01)).code).toBe("over_budget_line");
    expect((await rejected(10, { budgetLineId: 99 })).code).toBe("unknown_budget_line");
    await t.api.expense(grantId, travel, 440);
    expect((await rejected(0.01)).code).toBe("over_budget_line");
    expect((await t.client.getOk("/api/expenses")).totalCount).toBe(1);
    const body = problem(await t.api.postExpense(grantId, travel, 0, { spentOn: "today", description: "" }), 400);
    expect(Object.keys(body.errors).sort()).toEqual(["amount", "description", "spentOn"]);
    problem(await t.api.postExpense(99, travel, 10), 404);
  });

  it("are recorded together or not at all", async () => {
    const line = (amount: number) => ({ budgetLineId: travel, amount, spentOn: Today, description: "Train" });
    const batch = (...expenses: object[]) => t.client.post(`/api/grants/${grantId}/expense-batches`, { expenses });
    expect(created(await batch(line(200), line(100))).map((expense: any) => expense.number)).toEqual(["EXP-000001", "EXP-000002"]);
    expect(problem(await batch(line(100), line(100)), 422).code).toBe("over_budget_line");
    expect((await t.api.get(grantId)).spent).toBe(300);
    expect(Object.keys(problem(await batch(line(10), line(-1)), 400).errors)).toEqual(["expenses[1].amount"]);
    expect(problem(await batch(), 400).errors).toEqual({ expenses: ["Give at least one expense."] });
  });

  it("announce a budget line that is nearly spent", async () => {
    const first = await t.api.expense(grantId, travel, 320);
    await t.api.expense(grantId, travel, 10);
    expect(t.events.received("BudgetThresholdReached")).toMatchObject([
      { grantCode: "GR-1", budgetLineId: travel, budget: 400, spent: 320 },
    ]);
    ok(await t.client.post(`/api/expenses/${first.id}/void`, { reason: "Entered twice" }));
    await t.api.expense(grantId, travel, 320);
    expect(t.events.received("BudgetThresholdReached")).toHaveLength(2);
  });

  it("give their money back when they are voided", async () => {
    const { id } = await t.api.expense(grantId, travel, 440);
    const voidIt = () => t.client.as("user2").post(`/api/expenses/${id}/void`, { reason: "Entered twice" });
    expect(ok(await voidIt())).toMatchObject({ status: "Voided", voidedBy: "user2", voidReason: "Entered twice" });
    expect((await t.api.get(grantId)).spent).toBe(0);
    expect(problem(await voidIt(), 409).detail).toBe("Expense cannot move from Voided to Voided.");
    const other = await t.api.expense(grantId, travel, 440);
    ok(await t.api.step(grantId, "close"));
    expect(problem(await t.client.post(`/api/expenses/${other.id}/void`, { reason: "Too late" }), 422).code).toBe("grant_not_active");
    expect((await t.client.getOk(`/api/expenses/${other.id}`)).status).toBe("Recorded");
  });

  it("are filtered and exported", async () => {
    await t.api.expense(grantId, staff, 100, { spentOn: "2026-01-15", description: "Wages, January" });
    const { id } = await t.api.expense(grantId, travel, 20, { reference: "Receipt 9" });
    ok(await t.client.post(`/api/expenses/${id}/void`, { reason: "Wrong grant" }));
    const ids = async (query: string) => (await t.client.getOk(`/api/expenses?${query}`)).items.map((expense: any) => expense.id);
    expect(await ids("")).toEqual([2, 1]);
    expect(await ids(`grantId=${grantId}&budgetLineId=${staff}`)).toEqual([1]);
    expect(await ids("search=receipt")).toEqual([2]);
    expect(await ids("status=recorded")).toEqual([1]);
    expect(await ids("from=2026-02-01")).toEqual([2]);
    expect(await ids("to=2026-02-01")).toEqual([1]);
    const { headers, body } = await t.app.server.inject({ method: "GET", url: "/api/expenses/export?pageSize=1" });
    expect([headers["content-type"], headers["content-disposition"]]).toEqual(["text/csv", 'attachment; filename="expenses.csv"']);
    expect(body.split("\r\n")).toEqual([
      "Number,Grant,Category,Date,Amount,Description,Reference,Status",
      "EXP-000002,GR-1,TRAVEL,2026-03-16,20,Tools,Receipt 9,Voided",
      'EXP-000001,GR-1,STAFF,2026-01-15,100,"Wages, January",,Recorded',
      "",
    ]);
  });

  it("add up per month, category and funder", async () => {
    const other = await t.api.active({ code: "GR-2", funderId: 2 });
    await t.api.expense(grantId, staff, 100, { spentOn: "2026-01-15" });
    await t.api.expense(grantId, travel, 250);
    await t.api.expense(other.id, other.budget[1].id, 40);
    const { id } = await t.api.expense(grantId, staff, 300);
    ok(await t.client.post(`/api/expenses/${id}/void`, { reason: "Wrong grant" }));
    const all = await t.client.getOk("/api/spending?from=2026-01-01");
    expect(all.months.map((month: any) => [month.amount, month.total])).toEqual([
      [100, 100],
      [0, 100],
      [290, 390],
    ]);
    expect(all.categories.map((line: any) => [line.categoryCode, line.amount])).toEqual([
      ["TRAVEL", 290],
      ["STAFF", 100],
    ]);
    expect((await t.client.getOk(`/api/spending?grantId=${other.id}`)).categories).toEqual([
      { categoryId: travel, categoryCode: "TRAVEL", amount: 40 },
    ]);
    expect(await t.client.getOk("/api/funder-summary")).toMatchObject([
      { funderCode: "FUNDER-A", grants: 1, budget: 1_000, spent: 350, remaining: 650 },
      { funderCode: "FUNDER-B", grants: 1, spent: 40 },
    ]);
  });
});
