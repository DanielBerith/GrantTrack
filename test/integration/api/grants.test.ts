import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { FunderA, FunderB, NewGrant, Staff, startApp, Today, Travel, type TestApp } from "../support/harness.js";

describe("grants", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are drafted with a budget line per category", async () => {
    const response = await t.api.postGrant({ code: "gr-1" });
    const grant = created(response);
    expect(response.location).toBe(`/api/grants/${grant.id}`);
    expect(grant).toMatchObject({
      code: "GR-1",
      status: "Draft",
      funderCode: "FUNDER-A",
      total: 1_000,
      variancePercent: 10,
      thresholdPercent: 80,
      spent: 0,
      received: 0,
      budget: [
        { id: 1, categoryId: Staff, categoryCode: "STAFF", amount: 600, spent: 0 },
        { id: 2, categoryId: Travel, categoryCode: "TRAVEL", amount: 400, spent: 0 },
      ],
    });
    expect(await t.api.get(grant.id)).toEqual(grant);
  });

  it("check their details", async () => {
    await t.api.draft();
    expect(problem(await t.api.postGrant(), 409).detail).toBe("Grant code GR-1 is already in use.");
    problem(await t.api.postGrant({ code: "GR-2", funderId: 99 }), 404);
    problem(await t.api.postGrant({ code: "GR-2", budget: [{ categoryId: 99, amount: 10 }] }), 404);
    expect(problem(await t.api.postGrant({ code: "GR-2", total: 500 }), 422).code).toBe("budget_over_total");
    const twice = [
      { categoryId: Staff, amount: 1 },
      { categoryId: Staff, amount: 2 },
    ];
    expect(problem(await t.api.postGrant({ budget: twice }), 400).errors).toEqual({ budget: ["Must have one line per category."] });
    expect(problem(await t.api.postGrant({ endsOn: "2025-12-31" }), 400).errors).toEqual({ endsOn: ["Must be on or after startsOn."] });
    const wrong = { code: "A B", total: 0, variancePercent: 101, budget: [{ categoryId: 1, amount: 1.234 }] };
    expect(Object.keys(problem(await t.api.postGrant(wrong), 400).errors).sort()).toEqual([
      "budget[0].amount",
      "code",
      "total",
      "variancePercent",
    ]);
  });

  it("change until they start", async () => {
    const { id } = await t.api.draft({ budget: [] });
    const update = (changes: object) => t.client.put(`/api/grants/${id}`, { ...NewGrant, ...changes });
    expect(problem(await t.api.step(id, "activate"), 422).code).toBe("budget_incomplete");
    const changed = ok(await update({ title: "Garden", total: 600, funderId: FunderB, budget: [{ categoryId: Staff, amount: 600 }] }));
    expect(changed).toMatchObject({ title: "Garden", funderCode: "FUNDER-B", budget: [{ categoryCode: "STAFF", amount: 600 }] });
    expect(ok(await t.api.step(id, "activate")).status).toBe("Active");
    expect(problem(await update({}), 422).code).toBe("grant_started");
    expect(problem(await t.api.step(id, "cancel"), 409).detail).toBe("Grant cannot move from Active to Cancelled.");
  });

  it("close when nothing is open", async () => {
    const { id } = await t.api.active();
    const tranche = await t.api.tranche(id, 500);
    const report = await t.api.report(id, "2026-12-01");
    expect(problem(await t.api.step(id, "close"), 422).code).toBe("reports_open");
    ok(await t.api.reportStep(report.id, "submit"));
    expect(problem(await t.api.step(id, "close"), 422).code).toBe("tranches_open");
    ok(await t.api.trancheStep(tranche.id, "cancel", { reason: "Not needed" }));
    expect(ok(await t.api.step(id, "close", { note: "Accounts approved" }))).toMatchObject({
      status: "Closed",
      closedOn: Today,
      closingNote: "Accounts approved",
    });
    expect(problem(await t.api.reportStep(report.id, "return", { reason: "Unclear", dueOn: "2026-12-01" }), 422).code).toBe("grant_over");
    expect(problem(await t.client.post(`/api/grants/${id}/reports`, { title: "Extra", dueOn: "2026-12-01" }), 422).code).toBe("grant_over");
  });

  it("have a summary", async () => {
    const { id } = await t.api.active();
    await t.api.expense(id, 1, 650);
    await t.api.report(id, "2026-03-01");
    await t.api.report(id, "2026-12-01");
    const tranche = await t.api.tranche(id, 400);
    await t.api.tranche(id, 600);
    ok(await t.api.trancheStep(tranche.id, "release"));
    await t.api.dailyCheck();
    expect(await t.client.getOk(`/api/grants/${id}/summary`)).toMatchObject({
      code: "GR-1",
      budget: 1_000,
      spent: 650,
      remaining: 350,
      received: 400,
      toReceive: 600,
      balance: -250,
      openReports: 2,
      overdueReports: 1,
      plannedTranches: 1,
      lines: [
        { categoryCode: "STAFF", remaining: -50, available: 10 },
        { categoryCode: "TRAVEL", remaining: 400, available: 440 },
      ],
    });
  });

  it("are filtered", async () => {
    await t.api.active();
    await t.api.draft({ code: "GR-2", title: "Library", funderId: FunderB, startsOn: "2026-06-01", endsOn: "2027-05-31" });
    const codes = async (query: string) => (await t.client.getOk(`/api/grants?${query}`)).items.map((grant: any) => grant.code);
    expect(await codes("")).toEqual(["GR-1", "GR-2"]);
    expect(await codes("search=lib")).toEqual(["GR-2"]);
    expect(await codes(`funderId=${FunderA}`)).toEqual(["GR-1"]);
    expect(await codes("status=draft")).toEqual(["GR-2"]);
    expect(await codes("runsOn=2026-05-31")).toEqual(["GR-1"]);
    expect(await codes("endsBy=2026-12-31")).toEqual(["GR-1"]);
    expect(await codes("page=2&pageSize=1")).toEqual(["GR-2"]);
  });

  it("use active funders and categories", async () => {
    const { id } = await t.api.draft();
    ok(await t.client.post(`/api/funders/${FunderA}/deactivate`));
    ok(await t.client.post(`/api/categories/${Travel}/deactivate`));
    expect(problem(await t.api.postGrant({ code: "GR-2" }), 422).code).toBe("funder_inactive");
    expect(problem(await t.api.postGrant({ code: "GR-2", funderId: FunderB }), 422).code).toBe("category_inactive");
    expect(ok(await t.client.put(`/api/grants/${id}`, { ...NewGrant, title: "Garden" })).title).toBe("Garden");
  });

  it("have funders and categories to manage", async () => {
    const response = await t.client.post("/api/categories", { code: "rent", name: "Rent" });
    expect(created(response)).toEqual({ id: 3, code: "RENT", name: "Rent", isActive: true });
    expect(response.location).toBe("/api/categories/3");
    expect(problem(await t.client.post("/api/funders", { code: "funder-a", name: "Again" }), 409).detail).toBe(
      "Funder code FUNDER-A is already in use.",
    );
    expect(ok(await t.client.put("/api/categories/3", { name: "Rent and energy" })).name).toBe("Rent and energy");
    expect(ok(await t.client.post("/api/categories/3/deactivate")).isActive).toBe(false);
    const codes = async (query: string) => (await t.client.getOk(`/api/categories?${query}`)).items.map((item: any) => item.code);
    expect(await codes("isActive=true")).toEqual(["STAFF", "TRAVEL"]);
    expect(await codes("search=energy")).toEqual(["RENT"]);
  });
});
