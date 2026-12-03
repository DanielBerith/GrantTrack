import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { NewGrant, startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records every status of a grant", async () => {
    const { id } = await t.api.draft();
    ok(await t.api.as("user2").step(id, "activate"));
    ok(await t.api.as("user3").step(id, "close"));
    expect((await audit(`entityType=Grant&entityId=${id}`)).map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from Active to Closed", "user3"],
      ["Status changed from Draft to Active", "user2"],
      ["Grant created", "user1"],
    ]);
  });

  it("records an expense and what it did to the budget line", async () => {
    const grant = await t.api.active();
    const { id } = await t.api.as("user2").expense(grant.id, 1, 100);
    expect((await audit("actor=user2")).map((e) => [e.entityType, e.summary]).sort()).toEqual([
      ["BudgetLine", "Changed spent"],
      ["Expense", "Expense created"],
    ]);
    ok(await t.api.as("user2").client.post(`/api/expenses/${id}/void`, { reason: "Entered twice" }));
    const [line] = await audit("entityType=BudgetLine&action=updated");
    expect(line.changes).toEqual({ spent: { from: 100, to: 0 } });
  });

  it("records met conditions and the release of a tranche", async () => {
    const grant = await t.api.active();
    const tranche = await t.api.tranche(grant.id, 500, "Signed agreement");
    ok(await t.api.trancheStep(tranche.id, `conditions/${tranche.conditions[0].id}/met`));
    ok(await t.api.trancheStep(tranche.id, "release"));
    expect((await audit("entityType=Condition&action=updated"))[0].summary).toBe("Changed metOn, metBy");
    expect((await audit("entityType=Tranche&action=updated"))[0].summary).toBe("Status changed from Planned to Released");
    expect((await audit("entityType=Grant&action=updated"))[0].changes).toEqual({ received: { from: 0, to: 500 } });
  });

  it("records changed details and nothing else from the request", async () => {
    const { id } = await t.api.draft();
    ok(await t.client.put(`/api/grants/${id}`, { ...NewGrant, title: "Garden", colour: "red" }));
    const [entry] = await audit("entityType=Grant&action=updated");
    expect(entry).toMatchObject({ summary: "Changed title", changes: { title: { from: "Community garden", to: "Garden" } } });
  });

  it("filters by actor and time, and checks its filters", async () => {
    await t.api.draft();
    t.goToDay(2);
    await t.api.as("user8").draft({ code: "GR-2", budget: [] });
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-03-17")).map((e) => e.actor)).toEqual(["user8"]);
    expect((await audit("entityType=Grant&to=2026-03-17")).map((e) => e.actor)).toEqual(["user1"]);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("calls a request without an actor anonymous", async () => {
    const response = await t.app.server.inject({ method: "POST", url: "/api/funders", payload: { code: "FUNDER-C", name: "Funder C" } });
    expect(response.statusCode).toBe(201);
    expect((await audit("actor=anonymous")).map((e) => e.summary)).toEqual(["Funder created"]);
  });
});
