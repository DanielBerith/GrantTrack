import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { startApp, Today, type TestApp } from "../support/harness.js";

describe("tranches", () => {
  let t: TestApp;
  let grantId: number;

  beforeEach(async () => {
    t = await startApp();
    grantId = (await t.api.active()).id;
  });

  afterEach(async () => {
    await t.close();
  });

  it("are released when their conditions are met", async () => {
    const tranche = await t.api.tranche(grantId, 700, "Signed agreement", "Project plan");
    expect(tranche).toMatchObject({ sequence: 1, amount: 700, dueOn: "2026-04-01", status: "Planned", grantCode: "GR-1", isReady: false });
    const [agreement, plan] = tranche.conditions;
    expect(problem(await t.api.trancheStep(tranche.id, "release"), 422)).toMatchObject({
      code: "conditions_open",
      detail: "These conditions aren't met: Signed agreement; Project plan.",
    });
    const marked = ok(await t.api.as("user2").trancheStep(tranche.id, `conditions/${agreement.id}/met`));
    expect(marked.conditions[0]).toEqual({ id: agreement.id, text: "Signed agreement", metOn: Today, metBy: "user2" });
    ok(await t.client.delete(`/api/tranches/${tranche.id}/conditions/${plan.id}`));
    expect((await t.client.getOk(`/api/tranches/${tranche.id}`)).isReady).toBe(true);
    expect(ok(await t.api.trancheStep(tranche.id, "release"))).toMatchObject({
      status: "Released",
      releasedOn: Today,
      releasedBy: "user1",
    });
    expect(t.events.received("TrancheReleased")).toMatchObject([{ trancheId: tranche.id, grantCode: "GR-1", amount: 700, received: 700 }]);
    expect((await t.api.get(grantId)).received).toBe(700);
    problem(await t.api.trancheStep(tranche.id, "release"), 409);
  });

  it("are never released beyond the total of the grant", async () => {
    const first = await t.api.tranche(grantId, 700);
    const second = await t.api.tranche(grantId, 400);
    ok(await t.api.trancheStep(first.id, "release"));
    expect(problem(await t.api.trancheStep(second.id, "release"), 422)).toMatchObject({
      code: "over_grant_total",
      detail: "Only 300 of the grant can still be received.",
    });
    ok(await t.client.put(`/api/tranches/${second.id}`, { amount: 300, dueOn: "2026-05-01" }));
    ok(await t.api.trancheStep(second.id, "release"));
    expect((await t.api.get(grantId)).received).toBe(1_000);
  });

  it("can open a condition again, get another or be cancelled", async () => {
    const tranche = await t.api.tranche(grantId, 500, "Signed agreement");
    const condition = `conditions/${tranche.conditions[0].id}`;
    ok(await t.api.trancheStep(tranche.id, `${condition}/met`));
    expect(ok(await t.api.trancheStep(tranche.id, `${condition}/open`)).conditions[0].metOn).toBeNull();
    expect(ok(await t.api.trancheStep(tranche.id, "conditions", { text: "Project plan" })).conditions).toHaveLength(2);
    expect(problem(await t.api.trancheStep(tranche.id, "conditions/99/met"), 422).code).toBe("unknown_condition");
    expect(ok(await t.api.trancheStep(tranche.id, "cancel", { reason: "Not needed" }))).toMatchObject({ cancelReason: "Not needed" });
    expect(problem(await t.api.trancheStep(tranche.id, "conditions", { text: "More" }), 422).code).toBe("tranche_finished");
  });

  it("are filtered", async () => {
    const other = await t.api.active({ code: "GR-2" });
    const first = await t.api.tranche(grantId, 100);
    await t.api.tranche(other.id, 100);
    ok(await t.client.put(`/api/tranches/${first.id}`, { amount: 100, dueOn: "2026-09-01" }));
    const ids = async (query: string) => (await t.client.getOk(`/api/tranches?${query}`)).items.map((tranche: any) => tranche.id);
    expect(await ids("")).toEqual([2, 1]);
    expect(await ids(`grantId=${grantId}`)).toEqual([1]);
    expect(await ids("dueBy=2026-04-01")).toEqual([2]);
    expect(await ids("status=released")).toEqual([]);
  });
});

describe("reports", () => {
  let t: TestApp;
  let grantId: number;

  beforeEach(async () => {
    t = await startApp();
    grantId = (await t.api.active()).id;
  });

  afterEach(async () => {
    await t.close();
  });

  it("are flagged when they are overdue, once", async () => {
    const { id } = await t.api.report(grantId, Today);
    const draft = await t.api.draft({ code: "GR-2" });
    await t.api.report(draft.id, Today);
    expect((await t.api.dailyCheck()).overdueReports).toEqual([]);
    t.goToDay(1);
    expect((await t.api.dailyCheck()).overdueReports).toEqual([{ id, title: "Yearly report", dueOn: Today }]);
    expect((await t.api.dailyCheck()).overdueReports).toEqual([]);
    expect(t.events.received("ReportOverdue")).toMatchObject([{ reportId: id, grantId, dueOn: Today }]);
    expect(ok(await t.client.put(`/api/reports/${id}`, { dueOn: "2026-03-20" })).status).toBe("Pending");
    t.goToDay(5);
    expect((await t.api.dailyCheck()).overdueReports).toHaveLength(1);
  });

  it("are submitted and can be returned", async () => {
    const { id } = await t.api.report(grantId, "2026-04-01");
    expect(ok(await t.api.reportStep(id, "submit"))).toMatchObject({ status: "Submitted", submittedOn: Today, submittedBy: "user1" });
    problem(await t.api.reportStep(id, "submit"), 409);
    expect(ok(await t.api.reportStep(id, "return", { reason: "Unclear figures", dueOn: "2026-05-01" }))).toMatchObject({
      status: "Pending",
      dueOn: "2026-05-01",
      returnReason: "Unclear figures",
    });
    expect(Object.keys(problem(await t.api.reportStep(id, "return"), 400).errors)).toEqual(["reason", "dueOn"]);
  });

  it("are planned for every period of a grant", async () => {
    const schedule = () => t.client.post(`/api/grants/${grantId}/report-schedule`, { everyMonths: 6, daysToReport: 30 });
    expect(created(await schedule()).map((report: any) => [report.title, report.dueOn])).toEqual([
      ["Report from 2026-01-01 to 2026-06-30", "2026-07-30"],
      ["Report from 2026-07-01 to 2026-12-31", "2027-01-30"],
    ]);
    expect(problem(await schedule(), 422).code).toBe("reports_planned");
    const ids = async (query: string) => (await t.client.getOk(`/api/reports?${query}`)).items.map((report: any) => report.id);
    expect(await ids(`grantId=${grantId}&status=pending`)).toEqual([1, 2]);
    expect(await ids("dueBy=2026-12-31")).toEqual([1]);
  });

  it("are on the agenda with everything else that is due", async () => {
    await t.api.tranche(grantId, 500, "Signed agreement");
    await t.api.report(grantId, "2026-03-10");
    await t.api.draft({ code: "GR-2", endsOn: "2026-03-20" });
    const agenda = async (query = "") => (await t.client.getOk(`/api/agenda${query}`)).items.map((item: any) => [item.kind, item.daysLeft]);
    expect(await agenda()).toEqual([
      ["Report", -6],
      ["Tranche", 16],
    ]);
    expect(await agenda("?days=0")).toEqual([["Report", -6]]);
    expect(await agenda("?days=365&kind=grantend")).toEqual([["GrantEnd", 290]]);
  });

  it("are checked together with grants that end soon", async () => {
    t.goToDay(229);
    expect((await t.api.dailyCheck()).endingGrants).toEqual([]);
    t.goToDay(230);
    expect((await t.api.dailyCheck()).endingGrants).toEqual([{ id: grantId, code: "GR-1", endsOn: "2026-12-31" }]);
    expect((await t.api.dailyCheck()).endingGrants).toEqual([]);
    expect(t.events.received("GrantEndingSoon")).toMatchObject([{ grantCode: "GR-1", daysLeft: 60 }]);
    expect(ok(await t.api.step(grantId, "extend", { endsOn: "2027-01-31" })).endsOn).toBe("2027-01-31");
    t.goToDay(290);
    expect((await t.api.dailyCheck()).endingGrants).toHaveLength(1);
  });
});
