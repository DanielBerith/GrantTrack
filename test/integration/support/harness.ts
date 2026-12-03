import { buildApp, type App } from "../../../src/api/app.js";
import { addDays } from "../../../src/domain/common/dates.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, type ApiResponse } from "./client.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const StartTime = new Date("2026-03-16T09:00:00Z");
export const Today = "2026-03-16";
export const EventTypes = ["BudgetThresholdReached", "TrancheReleased", "ReportOverdue", "GrantEndingSoon"] as const;

/** Funders and categories of the test data. */
export const [FunderA, FunderB] = [1, 2];
export const [Staff, Travel] = [1, 2];

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: GrantApi;
  events: EventRecorder;
  /** Moves to the morning <days> days after the start. */
  goToDay(days: number): void;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  } else {
    await addCatalog(app);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  const goToDay = (days: number) => clock.set(new Date(`${addDays(Today, days)}T09:00:00Z`));
  return { app, clock, client, api: new GrantApi(client), events, goToDay, close: () => app.server.close() };
}

async function addCatalog({ services: { funders, categories } }: App): Promise<void> {
  await funders.create("setup", { code: "FUNDER-A", name: "Funder A" });
  await funders.create("setup", { code: "FUNDER-B", name: "Funder B" });
  await categories.create("setup", { code: "STAFF", name: "Staff" });
  await categories.create("setup", { code: "TRAVEL", name: "Travel" });
}

/** A grant of 1,000 for the year 2026. */
export const NewGrant = {
  code: "GR-1",
  title: "Community garden",
  funderId: FunderA,
  total: 1_000,
  startsOn: "2026-01-01",
  endsOn: "2026-12-31",
  budget: [
    { categoryId: Staff, amount: 600 },
    { categoryId: Travel, amount: 400 },
  ],
};

/** Shortcuts for grants and what belongs to them over HTTP. */
export class GrantApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  as(actor: string): GrantApi {
    return new GrantApi(this.client.as(actor));
  }

  postGrant(overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/grants", { ...NewGrant, ...overrides });
  }

  async draft(overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postGrant(overrides));
  }

  async active(overrides: Record<string, unknown> = {}): Promise<any> {
    const { id } = await this.draft(overrides);
    return ok(await this.step(id, "activate"));
  }

  get(grantId: number): Promise<any> {
    return this.client.getOk(`/api/grants/${grantId}`);
  }

  step(grantId: number, step: "activate" | "cancel" | "extend" | "close", body: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/grants/${grantId}/${step}`, body);
  }

  postExpense(grantId: number, budgetLineId: number, amount: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/grants/${grantId}/expenses`, {
      budgetLineId,
      amount,
      spentOn: Today,
      description: "Tools",
      ...overrides,
    });
  }

  async expense(grantId: number, budgetLineId: number, amount: number, overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postExpense(grantId, budgetLineId, amount, overrides));
  }

  async tranche(grantId: number, amount: number, ...conditions: string[]): Promise<any> {
    return created(await this.client.post(`/api/grants/${grantId}/tranches`, { amount, dueOn: "2026-04-01", conditions }));
  }

  trancheStep(trancheId: number, step: string, body: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/tranches/${trancheId}/${step}`, body);
  }

  async report(grantId: number, dueOn: string): Promise<any> {
    return created(await this.client.post(`/api/grants/${grantId}/reports`, { title: "Yearly report", dueOn }));
  }

  reportStep(reportId: number, step: "submit" | "return", body: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/reports/${reportId}/${step}`, body);
  }

  async dailyCheck(): Promise<any> {
    return ok(await this.client.post("/api/daily-checks"));
  }
}
