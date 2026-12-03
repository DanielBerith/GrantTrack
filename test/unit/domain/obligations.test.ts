import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { GrantReport } from "../../../src/domain/grants/grant-report.js";
import { reportingPeriods } from "../../../src/domain/grants/report-schedule.js";
import { Tranche } from "../../../src/domain/grants/tranche.js";
import { active, brokenRule, draft, Now, on, Today } from "../support/test-data.js";

describe("a tranche", () => {
  function tranche(grant = active(), amount = 500, ...conditions: string[]): Tranche {
    const planned = Tranche.plan(1, grant, amount, "2026-04-01", conditions);
    planned.assignId(21);
    planned.conditions.forEach((condition, i) => condition.assignId(31 + i));
    return planned;
  }

  it("is released once every condition is met", () => {
    const grant = active();
    const t = tranche(grant, 500, "Signed agreement", "Project plan");
    expect(() => t.release(grant, "user1", Now)).toThrow("These conditions aren't met: Signed agreement; Project plan.");
    t.markCondition(31, "user2", Now);
    expect(brokenRule(() => t.release(grant, "user1", Now))).toBe("conditions_open");
    t.markCondition(32, "user2", Now);
    expect(t.conditions[1]?.state).toEqual({ text: "Project plan", metOn: Today, metBy: "user2" });
    t.markCondition(31, null, Now);
    expect(brokenRule(() => t.release(grant, "user1", Now))).toBe("conditions_open");
    t.markCondition(31, "user2", Now);
    t.release(grant, "user1", Now);
    expect([t.state.status, t.state.releasedOn, t.state.releasedBy, grant.state.received]).toEqual(["Released", Today, "user1", 500]);
    expect(t.dequeueEvents()).toEqual([
      { type: "TrancheReleased", occurredAt: Now, trancheId: 21, grantId: grant.id, grantCode: "GR-1", amount: 500, received: 500 },
    ]);
  });

  it("is never released beyond the total of the grant", () => {
    const grant = active();
    tranche(grant, 600).release(grant, "user1", Now);
    const second = tranche(grant, 400.01);
    expect(brokenRule(() => second.release(grant, "user1", Now))).toBe("over_grant_total");
    expect([second.state.status, grant.state.received]).toEqual(["Planned", 600]);
    second.change(400, "2026-04-01", grant);
    second.release(grant, "user1", Now);
    expect(grant.state.received).toBe(1_000);
  });

  it("can be planned for a draft, but only released for an active grant", () => {
    const grant = draft();
    const t = tranche(grant);
    expect(brokenRule(() => t.release(grant, "user1", Now))).toBe("grant_not_active");
    grant.cancel();
    expect(brokenRule(() => tranche(grant))).toBe("grant_over");
  });

  it("checks its amount and conditions", () => {
    expect(brokenRule(() => tranche(active(), 1_000.01))).toBe("out_of_range");
    expect(brokenRule(() => tranche(active(), 10, " "))).toBe("required");
    const t = tranche(active(), 10, "Signed agreement");
    expect(brokenRule(() => t.markCondition(99, "user1", Now))).toBe("unknown_condition");
    t.addCondition("Project plan");
    t.removeCondition(31);
    expect(t.conditions.map((condition) => condition.state.text)).toEqual(["Project plan"]);
    Array.from({ length: 49 }, (_, i) => t.addCondition(`Condition ${i}`));
    expect(brokenRule(() => t.addCondition("One more"))).toBe("too_many_conditions");
  });

  it("doesn't change once it is cancelled", () => {
    const grant = active();
    const t = tranche(grant, 500, "Signed agreement");
    t.cancel("The funder has no money left");
    expect(t.state).toMatchObject({ status: "Cancelled", cancelReason: "The funder has no money left" });
    expect(() => t.release(grant, "user1", Now)).toThrow(InvalidStatusTransitionError);
    for (const change of [() => t.addCondition("More"), () => t.markCondition(31, "user1", Now), () => t.change(1, Today, grant)]) {
      expect(brokenRule(change)).toBe("tranche_finished");
    }
  });
});

describe("a report", () => {
  const report = (dueOn = "2026-03-15") => {
    const planned = GrantReport.plan(active(), "Yearly report", dueOn);
    planned.assignId(41);
    return planned;
  };

  it("is overdue from the day after it was due", () => {
    const r = report(Today);
    r.flagOverdue(Now);
    expect([r.state.status, r.dequeueEvents()]).toEqual(["Pending", []]);
    r.flagOverdue(on("2026-03-17"));
    expect(r.state.status).toBe("Overdue");
    expect(r.dequeueEvents()).toMatchObject([{ type: "ReportOverdue", reportId: 41, title: "Yearly report", dueOn: Today }]);
    expect(() => r.flagOverdue(on("2026-03-18"))).toThrow(InvalidStatusTransitionError);
  });

  it("is no longer overdue when it gets more time", () => {
    const r = report();
    r.flagOverdue(Now);
    r.reschedule("2026-03-10", Now);
    expect(r.state.status).toBe("Overdue");
    r.reschedule(Today, Now);
    expect(r.state).toMatchObject({ status: "Pending", dueOn: Today });
  });

  it("is submitted, and can be returned with another date", () => {
    const r = report();
    r.flagOverdue(Now);
    expect(brokenRule(() => r.return("Unclear figures", "2026-04-01", Now))).toBe("report_not_submitted");
    r.submit("user1", Now);
    expect(r.state).toMatchObject({ status: "Submitted", submittedOn: Today, submittedBy: "user1" });
    expect(() => r.submit("user1", Now)).toThrow(InvalidStatusTransitionError);
    expect(brokenRule(() => r.reschedule("2026-04-01", Now))).toBe("report_submitted");
    expect(brokenRule(() => r.return("Unclear figures", "2026-03-15", Now))).toBe("due_in_past");
    r.return("Unclear figures", "2026-04-01", Now);
    expect(r.state).toMatchObject({ status: "Pending", dueOn: "2026-04-01", submittedOn: null, returnReason: "Unclear figures" });
  });

  it("is due once the grant has started", () => {
    expect(brokenRule(() => report("2025-12-31"))).toBe("due_before_start");
  });
});

describe("the reporting periods of a grant", () => {
  it("follow each other until its end", () => {
    expect(reportingPeriods("2026-01-01", "2026-12-31", 6, 30)).toEqual([
      { from: "2026-01-01", to: "2026-06-30", dueOn: "2026-07-30" },
      { from: "2026-07-01", to: "2026-12-31", dueOn: "2027-01-30" },
    ]);
  });

  it("can end with a shorter one", () => {
    expect(reportingPeriods("2026-01-15", "2026-05-31", 3, 0).map((period) => [period.from, period.to])).toEqual([
      ["2026-01-15", "2026-04-14"],
      ["2026-04-15", "2026-05-31"],
    ]);
  });

  it("count from the start, also at the end of a month", () => {
    expect(reportingPeriods("2026-01-31", "2026-04-29", 1, 0).map((period) => [period.from, period.to])).toEqual([
      ["2026-01-31", "2026-02-27"],
      ["2026-02-28", "2026-03-30"],
      ["2026-03-31", "2026-04-29"],
    ]);
  });
});
