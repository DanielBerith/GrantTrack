CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `budget_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`grant_id` integer NOT NULL,
	`category_id` integer NOT NULL,
	`amount` real NOT NULL,
	`spent` real NOT NULL,
	`is_threshold_reported` integer NOT NULL,
	FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_budget_lines_category` ON `budget_lines` (`grant_id`,`category_id`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`is_active` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_categories_code` ON `categories` (`code`);--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`number` text NOT NULL,
	`grant_id` integer NOT NULL,
	`budget_line_id` integer NOT NULL,
	`spent_on` text NOT NULL,
	`amount` real NOT NULL,
	`description` text NOT NULL,
	`reference` text,
	`status` text NOT NULL,
	`recorded_on` text NOT NULL,
	`recorded_by` text NOT NULL,
	`voided_on` text,
	`voided_by` text,
	`void_reason` text,
	FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`budget_line_id`) REFERENCES `budget_lines`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_expenses_number` ON `expenses` (`number`);--> statement-breakpoint
CREATE INDEX `ix_expenses_grant` ON `expenses` (`grant_id`,`spent_on`);--> statement-breakpoint
CREATE INDEX `ix_expenses_budget_line` ON `expenses` (`budget_line_id`);--> statement-breakpoint
CREATE TABLE `funders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`is_active` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_funders_code` ON `funders` (`code`);--> statement-breakpoint
CREATE TABLE `grant_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`grant_id` integer NOT NULL,
	`title` text NOT NULL,
	`due_on` text NOT NULL,
	`status` text NOT NULL,
	`submitted_on` text,
	`submitted_by` text,
	`return_reason` text,
	FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_grant_reports_grant` ON `grant_reports` (`grant_id`);--> statement-breakpoint
CREATE INDEX `ix_grant_reports_due` ON `grant_reports` (`status`,`due_on`);--> statement-breakpoint
CREATE TABLE `grants` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`funder_id` integer NOT NULL,
	`total` real NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text NOT NULL,
	`variance_percent` real NOT NULL,
	`threshold_percent` real NOT NULL,
	`received` real NOT NULL,
	`status` text NOT NULL,
	`is_end_reported` integer NOT NULL,
	`closed_on` text,
	`closing_note` text,
	FOREIGN KEY (`funder_id`) REFERENCES `funders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_grants_code` ON `grants` (`code`);--> statement-breakpoint
CREATE INDEX `ix_grants_status` ON `grants` (`status`,`ends_on`);--> statement-breakpoint
CREATE TABLE `tranche_conditions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tranche_id` integer NOT NULL,
	`text` text NOT NULL,
	`met_on` text,
	`met_by` text,
	FOREIGN KEY (`tranche_id`) REFERENCES `tranches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_tranche_conditions_tranche` ON `tranche_conditions` (`tranche_id`);--> statement-breakpoint
CREATE TABLE `tranches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`grant_id` integer NOT NULL,
	`sequence` integer NOT NULL,
	`amount` real NOT NULL,
	`due_on` text NOT NULL,
	`status` text NOT NULL,
	`released_on` text,
	`released_by` text,
	`cancel_reason` text,
	FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_tranches_sequence` ON `tranches` (`grant_id`,`sequence`);