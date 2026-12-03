import { SystemActor, type Clock } from "../../application/common/ports.js";
import type { GrantDetailsDto } from "../../application/grants/grant-service.js";
import type { Services } from "../../application/services.js";
import { addDays, addMonths, atTime, dateOf } from "../../domain/common/dates.js";
import { ManualClock } from "../time/clocks.js";

const officer = "user1";
const bookkeeper = "user2";

const funders = { "FUNDER-A": "Funder A", "FUNDER-B": "Funder B", "FUNDER-C": "Funder C" };
const categories = { STAFF: "Staff", EQUIPMENT: "Equipment", TRAVEL: "Travel" };

/** Replays a year of grants, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).funders.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const past = new ManualClock(atTime(addDays(today, -400), 8));
  const services = servicesAt(past);
  const { grants, expenses, tranches, reports, overview } = services;
  const ids = await addCatalog(services);
  const day = (daysAgo: number) => addDays(today, -daysAgo);
  const goTo = async (daysAgo: number) => {
    past.set(atTime(day(daysAgo), 8));
    await overview.dailyCheck(SystemActor);
  };

  const draft = (code: string, title: string, funder: string, startsOn: string, endsOn: string, budget: Record<string, number>) =>
    grants.create(officer, {
      code,
      title,
      funderId: ids.get(funder),
      total: Object.values(budget).reduce((total, amount) => total + amount, 0),
      startsOn,
      endsOn,
      budget: Object.entries(budget).map(([category, amount]) => ({ categoryId: ids.get(category), amount })),
    });
  const spend = (grant: GrantDetailsDto, category: string, amount: number, description: string) => {
    const budgetLineId = grant.budget.find((line) => line.categoryCode === category)?.id;
    return expenses.record(bookkeeper, grant.id, { budgetLineId, amount, description, spentOn: dateOf(past.now()) });
  };
  const releaseAll = async (grantId: number, count: number) => {
    for (const { id, conditions } of tranches.list({ grantId, status: "Planned" }).items.slice(0, count)) {
      for (const condition of conditions) {
        await tranches.markCondition(officer, id, condition.id, true);
      }
      await tranches.release(bookkeeper, id);
    }
  };

  const garden = await draft("GR-101", "Community garden", "FUNDER-A", day(390), day(120), { STAFF: 12_000, EQUIPMENT: 8_000 });
  await tranches.plan(officer, garden.id, { amount: 20_000, dueOn: day(380), conditions: ["Signed agreement"] });
  await reports.plan(officer, garden.id, { title: "Final report", dueOn: day(100) });
  await grants.activate(officer, garden.id);
  const library = await draft("GR-102", "Mobile library", "FUNDER-B", day(360), addDays(addMonths(day(360), 24), -1), {
    STAFF: 40_000,
    EQUIPMENT: 25_000,
    TRAVEL: 5_000,
  });
  await tranches.plan(officer, library.id, { amount: 35_000, dueOn: day(350), conditions: ["Signed agreement", "Project plan"] });
  await tranches.plan(officer, library.id, {
    amount: 20_000,
    dueOn: addDays(today, 20),
    conditions: ["Yearly report accepted", "Half of the budget spent"],
  });
  await tranches.plan(officer, library.id, { amount: 15_000, dueOn: addDays(today, 300), conditions: ["Final report accepted"] });
  await reports.schedule(officer, library.id, { everyMonths: 6, daysToReport: 30 });
  await grants.activate(officer, library.id);

  await goTo(385);
  await releaseAll(garden.id, 1);
  await spend(garden, "EQUIPMENT", 6_400, "Greenhouse");
  await goTo(340);
  await releaseAll(library.id, 1);
  await spend(library, "EQUIPMENT", 24_000, "Van");
  await goTo(250);
  await spend(garden, "STAFF", 12_600, "Coordinator");
  await spend(library, "STAFF", 9_500, "Librarians, first half");
  const double = await spend(library, "TRAVEL", 900, "Fuel");
  await spend(library, "TRAVEL", 900, "Fuel");
  await expenses.void(bookkeeper, double.id, { reason: "Entered twice" });

  await goTo(180);
  const youth = await draft("GR-103", "Youth theatre", "FUNDER-A", day(170), addDays(today, 25), { STAFF: 9_000, TRAVEL: 3_000 });
  await tranches.plan(officer, youth.id, { amount: 12_000, dueOn: day(160) });
  await tranches.plan(officer, youth.id, { amount: 2_000, dueOn: day(100), conditions: ["Extra performances"] });
  await reports.plan(officer, youth.id, { title: "Interim report", dueOn: day(20) });
  await grants.activate(officer, youth.id);
  await goTo(150);
  await reports.submit(officer, reports.list({ grantId: library.id }).items[0]?.id ?? 0);
  await releaseAll(youth.id, 1);
  await spend(youth, "STAFF", 7_500, "Director");
  const late = tranches.list({ grantId: youth.id, status: "Planned" }).items[0];
  await tranches.cancel(officer, late?.id ?? 0, { reason: "No extra performances" });

  await goTo(90);
  await reports.submit(officer, reports.list({ grantId: garden.id }).items[0]?.id ?? 0);
  await grants.close(officer, garden.id, { note: "Accounts approved by the funder" });
  await goTo(30);
  await draft("GR-104", "Repair workshop", "FUNDER-C", addDays(today, 60), addDays(today, 425), { STAFF: 15_000, EQUIPMENT: 10_000 });
  const boat = await draft("GR-105", "Rowing boats", "FUNDER-C", addDays(today, 30), addDays(today, 200), { EQUIPMENT: 6_000 });
  await grants.cancel(officer, boat.id);
  await goTo(0);
  return true;
}

async function addCatalog(services: Services): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const [code, name] of Object.entries(funders)) {
    ids.set(code, (await services.funders.create(officer, { code, name })).id);
  }
  for (const [code, name] of Object.entries(categories)) {
    ids.set(code, (await services.categories.create(officer, { code, name })).id);
  }
  return ids;
}
