import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

describe("requests at the same moment", () => {
  let t: TestApp;
  let grantId: number;

  beforeEach(async () => {
    t = await startApp();
    grantId = (await t.api.active()).id;
  });

  afterEach(async () => {
    await t.close();
  });

  const statuses = (responses: { status: number }[]) => responses.map((response) => response.status).sort();

  it("never overspend a budget line", async () => {
    const spend = () => t.api.postExpense(grantId, 2, 150);
    expect(statuses(await Promise.all([spend(), spend(), spend()]))).toEqual([201, 201, 422]);
    expect((await t.api.get(grantId)).spent).toBe(300);
  });

  it("never receive more than the grant", async () => {
    const tranches = [await t.api.tranche(grantId, 600), await t.api.tranche(grantId, 600)];
    expect(statuses(await Promise.all(tranches.map(({ id }) => t.api.trancheStep(id, "release"))))).toEqual([200, 422]);
    expect((await t.api.get(grantId)).received).toBe(600);
  });
});
