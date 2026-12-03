import { describe, expect, it } from "vitest";
import { agendaOf } from "../../../src/domain/grants/agenda.js";
import { GrantReport } from "../../../src/domain/grants/grant-report.js";
import { funderSummaries, grantSummary } from "../../../src/domain/grants/grant-summary.js";
import { Grant } from "../../../src/domain/grants/grant.js";
import { spendingPerCategory, spendingPerMonth } from "../../../src/domain/grants/spending.js";
import { Tranche } from "../../../src/domain/grants/tranche.js";
import { active, Budget, Details, draft, funder, Now, Today } from "../support/test-data.js";

describe("the summary of a grant", () => {
  it("has its budget, spending and income", () => {
    const grant = active();
    grant.spend(11, 630, Today, Now);
    grant.spend(12, 100.5, Today, Now);
    grant.receive(500);
    expect(grantSummary(grant, Today)).toEqual({
      budget: 1_000,
      spent: 730.5,
      remaining: 269.5,
      received: 500,
      toReceive: 500,
      balance: -230.5,
      spentPercent: 73.1,
      elapsedPercent: 20.5,
      lines: [
        { id: 11, categoryId: 1, budget: 600, spent: 630, remaining: -30, available: 30, spentPercent: 105 },
        { id: 12, categoryId: 2, budget: 400, spent: 100.5, remaining: 299.5, available: 339.5, spentPercent: 25.1 },
      ],
    });
  });

  it.each([
    ["2025-12-31", 0],
    ["2026-01-01", 0.3],
    ["2026-12-31", 100],
    ["2027-06-01", 100],
  ])("on %s has %d%% of the time behind it", (date, elapsed) => {
    expect(grantSummary(active(), date).elapsedPercent).toBe(elapsed);
  });
});

describe("the summary per funder", () => {
  it("adds up the grants, the largest funder first", () => {
    const small = active();
    const large = Grant.draft("GR-2", { ...Details, total: 5_000 }, funder(8), Budget);
    const other = active();
    small.spend(11, 100, Today, Now);
    other.spend(12, 50, Today, Now);
    other.receive(300);
    expect(funderSummaries([small, large, other])).toEqual([
      { funderId: 8, grants: 1, budget: 5_000, spent: 0, remaining: 5_000, received: 0 },
      { funderId: 3, grants: 2, budget: 2_000, spent: 150, remaining: 1_850, received: 300 },
    ]);
  });
});

describe("spending over time", () => {
  const facts = [
    { categoryId: 1, spentOn: "2026-01-31", amount: 10.1 },
    { categoryId: 2, spentOn: "2026-01-02", amount: 20.2 },
    { categoryId: 1, spentOn: "2026-03-01", amount: 5 },
  ];

  it("adds up per month", () => {
    expect(spendingPerMonth(facts, "2026-01-01", "2026-03-15")).toEqual([
      { month: "2026-01", amount: 30.3, total: 30.3 },
      { month: "2026-02", amount: 0, total: 30.3 },
      { month: "2026-03", amount: 5, total: 35.3 },
    ]);
  });

  it("adds up per category, the highest first", () => {
    expect(spendingPerCategory(facts)).toEqual([
      { categoryId: 2, amount: 20.2 },
      { categoryId: 1, amount: 15.1 },
    ]);
  });
});

describe("the agenda of a grant", () => {
  it("has what still has to happen", () => {
    const grant = active();
    const [done, late] = [GrantReport.plan(grant, "First report", "2026-02-01"), GrantReport.plan(grant, "Second report", "2026-03-06")];
    done.submit("user1", Now);
    const [next, cancelled] = [
      Tranche.plan(1, grant, 500, "2026-04-01", ["Signed agreement"]),
      Tranche.plan(2, grant, 500, "2026-05-01", []),
    ];
    cancelled.cancel("No longer needed");
    expect(agendaOf(grant, [done, late], [next, cancelled], Today)).toEqual([
      { kind: "GrantEnd", id: grant.id, grantCode: "GR-1", what: "Community garden ends", dueOn: "2026-12-31", daysLeft: 290 },
      { kind: "Report", id: 0, grantCode: "GR-1", what: "Second report", dueOn: "2026-03-06", daysLeft: -10 },
      { kind: "Tranche", id: 0, grantCode: "GR-1", what: "Tranche 1 of 500, open conditions: 1", dueOn: "2026-04-01", daysLeft: 16 },
    ]);
  });

  it("is empty for a grant that isn't active", () => {
    expect(agendaOf(draft(), [], [], Today)).toEqual([]);
  });
});
