import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExpenseStatuses } from "../../../src/domain/grants/expense.js";
import { ReportStatuses } from "../../../src/domain/grants/grant-report.js";
import { GrantStatuses } from "../../../src/domain/grants/grant.js";
import { TrancheStatuses } from "../../../src/domain/grants/tranche.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({ seed: true });
  });

  afterAll(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(url)).items;

  it.each([
    ["grants", GrantStatuses],
    ["expenses", ExpenseStatuses],
    ["tranches", TrancheStatuses],
    ["reports", ReportStatuses],
  ])("has %s in every status", async (name, statuses) => {
    expect([...new Set((await items(`/api/${name}`)).map((item) => item.status))].sort()).toEqual([...statuses].sort());
  });

  it("has a budget line over its budget, within the variance", async () => {
    const { lines } = await t.client.getOk("/api/grants/1/summary");
    expect(lines[0]).toMatchObject({ budget: 12_000, spent: 12_600, available: 600 });
  });

  it("has a grant that ends soon and a full agenda", async () => {
    expect((await items("/api/grants?status=Active")).map((grant) => grant.isEndReported)).toEqual([false, true]);
    expect((await items("/api/agenda")).map((item) => item.kind)).toEqual(["Report", "Tranche", "GrantEnd", "Report"]);
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });

  it.each(["2026-01-01T00:00:00Z", "2028-02-29T23:59:00Z", "2027-12-31T06:00:00Z"])("loads on %s", async (now) => {
    const other = await startApp({ seed: true, now });
    expect((await other.client.getOk("/api/grants")).totalCount).toBe(5);
    expect((await other.client.getOk("/api/reports?status=Overdue")).totalCount).toBe(1);
    await other.close();
  });
});
