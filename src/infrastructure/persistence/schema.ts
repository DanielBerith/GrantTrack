import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

const catalogColumns = () => ({
  id: integer("id").primaryKey({ autoIncrement: true }),
  version: integer("version").notNull(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull(),
});

export const funders = sqliteTable("funders", catalogColumns(), (t) => [uniqueIndex("ux_funders_code").on(t.code)]);

export const categories = sqliteTable("categories", catalogColumns(), (t) => [uniqueIndex("ux_categories_code").on(t.code)]);

export const grants = sqliteTable(
  "grants",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    title: text("title").notNull(),
    funderId: integer("funder_id")
      .notNull()
      .references(() => funders.id),
    total: real("total").notNull(),
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on").notNull(),
    variancePercent: real("variance_percent").notNull(),
    thresholdPercent: real("threshold_percent").notNull(),
    received: real("received").notNull(),
    status: text("status").notNull(),
    isEndReported: integer("is_end_reported", { mode: "boolean" }).notNull(),
    closedOn: text("closed_on"),
    closingNote: text("closing_note"),
  },
  (t) => [uniqueIndex("ux_grants_code").on(t.code), index("ix_grants_status").on(t.status, t.endsOn)],
);

export const budgetLines = sqliteTable(
  "budget_lines",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    grantId: integer("grant_id")
      .notNull()
      .references(() => grants.id),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id),
    amount: real("amount").notNull(),
    spent: real("spent").notNull(),
    isThresholdReported: integer("is_threshold_reported", { mode: "boolean" }).notNull(),
  },
  (t) => [uniqueIndex("ux_budget_lines_category").on(t.grantId, t.categoryId)],
);

export const expenses = sqliteTable(
  "expenses",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    number: text("number").notNull(),
    grantId: integer("grant_id")
      .notNull()
      .references(() => grants.id),
    budgetLineId: integer("budget_line_id")
      .notNull()
      .references(() => budgetLines.id),
    spentOn: text("spent_on").notNull(),
    amount: real("amount").notNull(),
    description: text("description").notNull(),
    reference: text("reference"),
    status: text("status").notNull(),
    recordedOn: text("recorded_on").notNull(),
    recordedBy: text("recorded_by").notNull(),
    voidedOn: text("voided_on"),
    voidedBy: text("voided_by"),
    voidReason: text("void_reason"),
  },
  (t) => [
    uniqueIndex("ux_expenses_number").on(t.number),
    index("ix_expenses_grant").on(t.grantId, t.spentOn),
    index("ix_expenses_budget_line").on(t.budgetLineId),
  ],
);

export const tranches = sqliteTable(
  "tranches",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    grantId: integer("grant_id")
      .notNull()
      .references(() => grants.id),
    sequence: integer("sequence").notNull(),
    amount: real("amount").notNull(),
    dueOn: text("due_on").notNull(),
    status: text("status").notNull(),
    releasedOn: text("released_on"),
    releasedBy: text("released_by"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [uniqueIndex("ux_tranches_sequence").on(t.grantId, t.sequence)],
);

export const trancheConditions = sqliteTable(
  "tranche_conditions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    trancheId: integer("tranche_id")
      .notNull()
      .references(() => tranches.id),
    text: text("text").notNull(),
    metOn: text("met_on"),
    metBy: text("met_by"),
  },
  (t) => [index("ix_tranche_conditions_tranche").on(t.trancheId)],
);

export const grantReports = sqliteTable(
  "grant_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    grantId: integer("grant_id")
      .notNull()
      .references(() => grants.id),
    title: text("title").notNull(),
    dueOn: text("due_on").notNull(),
    status: text("status").notNull(),
    submittedOn: text("submitted_on"),
    submittedBy: text("submitted_by"),
    returnReason: text("return_reason"),
  },
  (t) => [index("ix_grant_reports_grant").on(t.grantId), index("ix_grant_reports_due").on(t.status, t.dueOn)],
);
