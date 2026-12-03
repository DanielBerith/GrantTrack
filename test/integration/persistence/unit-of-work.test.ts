import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { Category, Funder, newItem } from "../../../src/domain/catalog/catalog-item.js";
import { Grant } from "../../../src/domain/grants/grant.js";
import { Tranche } from "../../../src/domain/grants/tranche.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { NewGrant, StartTime } from "../support/harness.js";

const funder = (code: string) => new Funder(newItem(code, "Funder A"));

const details = { ...NewGrant, variancePercent: 10, thresholdPercent: 80 };

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("TrancheReleased", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => {
      const added = tx.funders.add(funder("FUNDER-A"));
      tx.categories.add(new Category(newItem("STAFF", "Staff")));
      tx.save();
      const grant = tx.grants.add(Grant.draft("GR-1", details, added, [{ categoryId: 1, amount: 1_000 }]));
      grant.activate();
    });
  });

  afterEach(() => {
    database.close();
  });

  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);

  function releasedTranche(grant: Grant): Tranche {
    const tranche = Tranche.plan(1, grant, 500, "2026-04-01", []);
    tranche.release(grant, "user1", StartTime);
    return tranche;
  }

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      tx.funders.add(funder("FUNDER-B"));
      tx.tranches.add(releasedTranche(found(tx.grants.get(1), "Grant", 1)));
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => [tx.funders.codeTaken("FUNDER-B"), tx.grants.get(1)?.state.received])).toEqual([false, 0]);
    expect([audits(), recorder.events]).toEqual([4, []]);
  });

  it("refuses a record that points nowhere", async () => {
    const work = uow.write("user1", (tx) => {
      tx.grants.add(Grant.draft("GR-2", details, funder("FUNDER-B"), []));
    });
    await expect(work).rejects.toThrow();
    expect(uow.read((tx) => tx.grants.codeTaken("GR-2"))).toBe(false);
  });

  it("publishes events once the work is saved, with the new id", async () => {
    await uow.write("user1", (tx) => {
      tx.tranches.add(releasedTranche(found(tx.grants.get(1), "Grant", 1)));
      tx.save();
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("TrancheReleased")).toMatchObject([{ trancheId: 1, grantId: 1, received: 500 }]);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const loaded = found(tx.funders.get(1), "Funder", 1);
      database.db.run(sql`update funders set version = version + 1 where id = 1`);
      loaded.rename("Funder B");
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(uow.read((tx) => tx.funders.get(1)?.state.name)).toBe("Funder A");
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => void tx.funders.add(funder("FUNDER-A")));
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.funders.get(1), "Funder", 1).rename("Funder A"));
    expect([audits(), uow.read((tx) => tx.funders.get(1)?.version)]).toEqual([4, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.grants.get(1)).toBe(tx.grants.withStatus("Active")[0]));
  });
});
