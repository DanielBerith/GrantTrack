import { SystemActor } from "../application/common/ports.js";
import type { ReportOverdue } from "../domain/grants/grant-report.js";
import type { BudgetThresholdReached, GrantEndingSoon } from "../domain/grants/grant.js";
import type { TrancheReleased } from "../domain/grants/tranche.js";
import { DailyJob } from "../infrastructure/jobs/daily-job.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText, readTimeOfDay } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5099, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "granttrack.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const jobEnabled = readBoolean(env, "DAILY_JOB_ENABLED", true);
const minuteOfDay = readTimeOfDay(env, "DAILY_JOB_TIME", "03:00");
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, services, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<BudgetThresholdReached>("BudgetThresholdReached", (e) =>
  server.log.info(`Grant ${e.grantCode} spent ${e.spent} of ${e.budget} on budget line ${e.budgetLineId}.`),
);
events.register<TrancheReleased>("TrancheReleased", (e) => server.log.info(`Grant ${e.grantCode} received ${e.amount}.`));
events.register<ReportOverdue>("ReportOverdue", (e) => server.log.info(`${e.title} was due on ${e.dueOn}.`));
events.register<GrantEndingSoon>("GrantEndingSoon", (e) => server.log.info(`Grant ${e.grantCode} ends on ${e.endsOn}.`));

if (jobEnabled) {
  const job = new DailyJob({
    name: "Grant check",
    clock,
    minuteOfDay,
    work: async () => {
      const { overdueReports, endingGrants } = await services.overview.dailyCheck(SystemActor);
      return `${overdueReports.length} more reports are overdue and ${endingGrants.length} more grants end soon`;
    },
    logger: { info: (message) => server.log.info(message), error: (message, error) => server.log.error({ err: error }, message) },
  });
  job.start();
  server.addHook("onClose", async () => job.stop());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
