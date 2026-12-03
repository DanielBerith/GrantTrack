import type { FastifyInstance } from "fastify";
import type { CatalogService } from "../../application/catalog/catalog-service.js";
import type { Services } from "../../application/services.js";
import type { CatalogItem } from "../../domain/catalog/catalog-item.js";
import { actorOf, created, idParam } from "../http.js";

export function catalogRoutes<I extends CatalogItem>(app: FastifyInstance, base: string, items: CatalogService<I>): void {
  const one = `${base}/:id`;
  app.get(base, async (request) => items.list(request.query));
  app.get(one, async (request) => items.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await items.create(actorOf(request), request.body)));
  app.put(one, async (request) => items.rename(actorOf(request), idParam(request), request.body));
  app.post(`${one}/activate`, async (request) => items.setActive(actorOf(request), idParam(request), true));
  app.post(`${one}/deactivate`, async (request) => items.setActive(actorOf(request), idParam(request), false));
}

export function grantRoutes(app: FastifyInstance, { grants }: Services): void {
  const base = "/api/grants";
  const one = `${base}/:id`;
  app.get(base, async (request) => grants.list(request.query));
  app.get(one, async (request) => grants.get(idParam(request)));
  app.get(`${one}/summary`, async (request) => grants.summary(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await grants.create(actorOf(request), request.body)));
  app.put(one, async (request) => grants.update(actorOf(request), idParam(request), request.body));
  app.post(`${one}/activate`, async (request) => grants.activate(actorOf(request), idParam(request)));
  app.post(`${one}/cancel`, async (request) => grants.cancel(actorOf(request), idParam(request)));
  app.post(`${one}/extend`, async (request) => grants.extend(actorOf(request), idParam(request), request.body));
  app.post(`${one}/close`, async (request) => grants.close(actorOf(request), idParam(request), request.body));
}

export function expenseRoutes(app: FastifyInstance, { expenses }: Services): void {
  const base = "/api/expenses";
  const ofGrant = "/api/grants/:id/expenses";
  app.get(base, async (request) => expenses.list(request.query));
  app.get(`${base}/:id`, async (request) => expenses.get(idParam(request)));
  app.get(`${base}/export`, async (request, reply) =>
    reply.type("text/csv").header("content-disposition", 'attachment; filename="expenses.csv"').send(expenses.export(request.query)),
  );
  app.post(ofGrant, async (request, reply) =>
    created(reply, base, await expenses.record(actorOf(request), idParam(request), request.body)),
  );
  app.post("/api/grants/:id/expense-batches", async (request, reply) =>
    reply.code(201).send(await expenses.recordBatch(actorOf(request), idParam(request), request.body)),
  );
  app.post(`${base}/:id/void`, async (request) => expenses.void(actorOf(request), idParam(request), request.body));
}

export function trancheRoutes(app: FastifyInstance, { tranches }: Services): void {
  const base = "/api/tranches";
  const one = `${base}/:id`;
  const condition = `${one}/conditions/:conditionId`;
  const conditionId = "conditionId";
  app.get(base, async (request) => tranches.list(request.query));
  app.get(one, async (request) => tranches.get(idParam(request)));
  app.post("/api/grants/:id/tranches", async (request, reply) =>
    created(reply, base, await tranches.plan(actorOf(request), idParam(request), request.body)),
  );
  app.put(one, async (request) => tranches.update(actorOf(request), idParam(request), request.body));
  app.post(`${one}/conditions`, async (request) => tranches.addCondition(actorOf(request), idParam(request), request.body));
  app.delete(condition, async (request) => tranches.removeCondition(actorOf(request), idParam(request), idParam(request, conditionId)));
  app.post(`${condition}/met`, async (request) =>
    tranches.markCondition(actorOf(request), idParam(request), idParam(request, conditionId), true),
  );
  app.post(`${condition}/open`, async (request) =>
    tranches.markCondition(actorOf(request), idParam(request), idParam(request, conditionId), false),
  );
  app.post(`${one}/release`, async (request) => tranches.release(actorOf(request), idParam(request)));
  app.post(`${one}/cancel`, async (request) => tranches.cancel(actorOf(request), idParam(request), request.body));
}

export function reportRoutes(app: FastifyInstance, { reports }: Services): void {
  const base = "/api/reports";
  const one = `${base}/:id`;
  app.get(base, async (request) => reports.list(request.query));
  app.get(one, async (request) => reports.get(idParam(request)));
  app.post("/api/grants/:id/reports", async (request, reply) =>
    created(reply, base, await reports.plan(actorOf(request), idParam(request), request.body)),
  );
  app.post("/api/grants/:id/report-schedule", async (request, reply) =>
    reply.code(201).send(await reports.schedule(actorOf(request), idParam(request), request.body)),
  );
  app.put(one, async (request) => reports.reschedule(actorOf(request), idParam(request), request.body));
  app.post(`${one}/submit`, async (request) => reports.submit(actorOf(request), idParam(request)));
  app.post(`${one}/return`, async (request) => reports.return(actorOf(request), idParam(request), request.body));
}

export function overviewRoutes(app: FastifyInstance, { overview }: Services): void {
  app.get("/api/agenda", async (request) => overview.agenda(request.query));
  app.get("/api/funder-summary", async () => overview.funders());
  app.get("/api/spending", async (request) => overview.spending(request.query));
  app.post("/api/daily-checks", async (request) => overview.dailyCheck(actorOf(request)));
}
