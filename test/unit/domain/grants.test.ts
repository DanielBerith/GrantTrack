import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { spendingLimit } from "../../../src/domain/grants/budget-line.js";
import { Expense } from "../../../src/domain/grants/expense.js";
import { GrantStatuses, type Grant, type GrantStatus } from "../../../src/domain/grants/grant.js";
import { active, brokenRule, Budget, Details, draft, funder, Now, on, Today } from "../support/test-data.js";

describe("a grant", () => {
  const nothingOpen = { reports: 0, tranches: 0 };
  const moves: Record<Exclude<GrantStatus, "Draft">, (g: Grant) => void> = {
    Active: (g) => g.activate(),
    Closed: (g) => g.close(nothingOpen, null, Now),
    Cancelled: (g) => g.cancel(),
  };
  const paths: Record<GrantStatus, (keyof typeof moves)[]> = {
    Draft: [],
    Active: ["Active"],
    Closed: ["Active", "Closed"],
    Cancelled: ["Cancelled"],
  };
  const allowed: Record<GrantStatus, string[]> = { Draft: ["Active", "Cancelled"], Active: ["Closed"], Closed: [], Cancelled: [] };
  const at = (status: GrantStatus) => {
    const grant = draft();
    paths[status].forEach((step) => moves[step](grant));
    return grant;
  };

  describe.each(GrantStatuses)("that is %s", (from) => {
    it.each(Object.keys(moves) as (keyof typeof moves)[])("%s", (to) => {
      const grant = at(from);
      if (allowed[from].includes(to)) {
        moves[to](grant);
        expect(grant.state.status).toBe(to);
      } else {
        expect(() => moves[to](grant)).toThrow(InvalidStatusTransitionError);
        expect(grant.state.status).toBe(from);
      }
    });
  });

  it("keeps its budget lines when a draft changes", () => {
    const grant = draft();
    grant.update({ ...Details, title: "Garden", total: 1_500 }, funder(4), [
      { categoryId: 2, amount: 700 },
      { categoryId: 5, amount: 800 },
    ]);
    expect(grant.state).toMatchObject({ code: "GR-1", title: "Garden", total: 1_500, funderId: 4 });
    expect(grant.lines.map((line) => [line.id, line.state.categoryId, line.state.amount])).toEqual([
      [12, 2, 700],
      [0, 5, 800],
    ]);
  });

  it("checks its details", () => {
    expect(brokenRule(() => draft({ endsOn: "2025-12-31" }))).toBe("ends_before_start");
    expect(brokenRule(() => draft({ total: 999.99 }))).toBe("budget_over_total");
    expect(brokenRule(() => draft({ title: " " }))).toBe("required");
    expect(brokenRule(() => draft({ variancePercent: 101 }))).toBe("out_of_range");
    expect(brokenRule(() => draft({}, [{ categoryId: 1, amount: 0 }]))).toBe("out_of_range");
    expect(brokenRule(() => active().update(Details, funder(), Budget))).toBe("grant_started");
  });

  it("starts only when its whole total is budgeted", () => {
    const grant = draft({ total: 1_200 });
    expect(() => grant.activate()).toThrow("The budget lines add up to 1000 of 1200.");
    expect(grant.state.status).toBe("Draft");
  });

  it("closes once every report and tranche is finished", () => {
    const grant = active();
    expect(brokenRule(() => grant.close({ reports: 1, tranches: 0 }, null, Now))).toBe("reports_open");
    expect(brokenRule(() => grant.close({ reports: 0, tranches: 2 }, null, Now))).toBe("tranches_open");
    grant.close(nothingOpen, " Accounts approved ", Now);
    expect(grant.state).toMatchObject({ status: "Closed", closedOn: Today, closingNote: "Accounts approved" });
  });

  it("receives up to its total", () => {
    const grant = active();
    grant.receive(999.9);
    expect(() => grant.receive(0.11)).toThrow("Only 0.1 of the grant can still be received.");
    grant.receive(0.1);
    expect(grant.state.received).toBe(1_000);
    expect(brokenRule(() => draft().receive(1))).toBe("grant_not_active");
  });

  it("announces its end once, and again after an extension", () => {
    const grant = active();
    const announced = (date: string) => {
      grant.reportEnd(on(date));
      return grant.dequeueEvents();
    };
    expect(announced("2026-10-31")).toEqual([]);
    expect(announced("2026-11-01")).toMatchObject([{ type: "GrantEndingSoon", grantCode: "GR-1", endsOn: "2026-12-31", daysLeft: 60 }]);
    expect(announced("2026-11-03")).toEqual([]);
    expect(brokenRule(() => grant.extend("2026-12-31"))).toBe("not_later");
    grant.extend("2027-03-31");
    expect(announced("2026-11-03")).toEqual([]);
    expect(announced("2027-03-31")).toMatchObject([{ endsOn: "2027-03-31", daysLeft: 0 }]);
    expect(brokenRule(() => draft().extend("2027-03-31"))).toBe("grant_not_active");
  });

  it("announces nothing after its end or before it started", () => {
    const [ended, planned] = [active(), draft()];
    ended.reportEnd(on("2027-01-01"));
    planned.reportEnd(on("2026-12-01"));
    expect([ended.dequeueEvents(), planned.dequeueEvents()]).toEqual([[], []]);
  });
});

describe("spending", () => {
  it.each([
    [600, 10, 660],
    [600, 0, 600],
    [33.33, 7.5, 35.83],
  ])("of %d with a variance of %d%% stops at %d", (amount, variance, limit) => {
    expect(spendingLimit(amount, variance)).toBe(limit);
  });

  it("can go over a budget line by the variance, but no further", () => {
    const grant = active();
    grant.spend(11, 650, Today, Now);
    expect(() => grant.spend(11, 10.01, Today, Now)).toThrow("Only 10 can still be spent on this budget line, so 10.01 is too much.");
    grant.spend(11, 10, Today, Now);
    expect([grant.spent, grant.lineWith(11).state.spent]).toEqual([660, 660]);
    const strict = active({ variancePercent: 0 });
    expect(brokenRule(() => strict.spend(12, 400.01, Today, Now))).toBe("over_budget_line");
  });

  it.each([
    ["2025-12-31", "outside_grant_dates"],
    ["2027-01-01", "outside_grant_dates"],
    ["2026-03-17", "date_in_future"],
  ])("is refused on %s", (spentOn, code) => {
    expect(brokenRule(() => active().spend(11, 10, spentOn, Now))).toBe(code);
  });

  it("is possible on the first and last day", () => {
    const grant = active();
    grant.spend(11, 10, "2026-01-01", Now);
    grant.spend(11, 10, "2026-12-31", on("2027-01-15"));
    expect(grant.spent).toBe(20);
  });

  it("needs an active grant and one of its budget lines", () => {
    expect(brokenRule(() => draft().spend(11, 10, Today, Now))).toBe("grant_not_active");
    expect(brokenRule(() => active().spend(99, 10, Today, Now))).toBe("unknown_budget_line");
  });

  it("announces a budget line when it reaches the threshold", () => {
    const grant = active();
    grant.spend(11, 479.99, Today, Now);
    expect(grant.dequeueEvents()).toEqual([]);
    grant.spend(11, 0.01, Today, Now);
    grant.spend(11, 50, Today, Now);
    expect(grant.dequeueEvents()).toEqual([
      { type: "BudgetThresholdReached", occurredAt: Now, grantId: grant.id, grantCode: "GR-1", budgetLineId: 11, budget: 600, spent: 480 },
    ]);
  });

  it("can be taken back, after which the threshold counts again", () => {
    const grant = active();
    grant.spend(11, 500, Today, Now);
    grant.takeBack(11, 10);
    grant.spend(11, 10, Today, Now);
    expect(grant.dequeueEvents()).toHaveLength(1);
    grant.takeBack(11, 100);
    expect(grant.spent).toBe(400);
    grant.spend(11, 80, Today, Now);
    expect(grant.dequeueEvents()).toMatchObject([{ spent: 480 }]);
  });
});

describe("an expense", () => {
  const details = { budgetLineId: 11, spentOn: Today, amount: 25.5, description: "Tools", reference: " " };

  it("is voided once, with a reason", () => {
    const expense = Expense.record(7, 1, details, "user2", Now);
    expect(expense.state).toMatchObject({ number: "EXP-000007", amount: 25.5, reference: null, status: "Recorded", recordedBy: "user2" });
    expect(brokenRule(() => expense.void(" ", "user1", Now))).toBe("required");
    expense.void("Entered twice", "user1", Now);
    expect(expense.state).toMatchObject({ status: "Voided", voidedOn: Today, voidedBy: "user1", voidReason: "Entered twice" });
    expect(() => expense.void("Again", "user1", Now)).toThrow(InvalidStatusTransitionError);
  });

  it("needs an amount and a description", () => {
    expect(brokenRule(() => Expense.record(7, 1, { ...details, amount: 0 }, "user2", Now))).toBe("out_of_range");
    expect(brokenRule(() => Expense.record(7, 1, { ...details, description: "" }, "user2", Now))).toBe("required");
  });
});
