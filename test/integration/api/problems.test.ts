import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/funders/99999",
    "/api/categories/99999",
    "/api/grants/99999",
    "/api/grants/99999/summary",
    "/api/grants/abc",
    "/api/expenses/99999",
    "/api/tranches/99999",
    "/api/reports/99999",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/grants", '{"code":'],
    ["/api/funders", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/grants", "code=GR-1", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/funders?isActive=maybe", "isActive"],
    ["/api/grants?status=Lost", "status"],
    ["/api/grants?runsOn=2026-02-30", "runsOn"],
    ["/api/expenses?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/expenses/export?status=Lost", "status"],
    ["/api/tranches?dueBy=soon", "dueBy"],
    ["/api/reports?pageSize=101", "pageSize"],
    ["/api/agenda?kind=Party", "kind"],
    ["/api/spending?grantId=0", "grantId"],
    ["/api/spending?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    expect(problem(await t.api.postGrant({ total: 900 }), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "budget_over_total",
      detail: "The budget lines add up to 1000, which is more than the total of 900.",
    });
  });
});
