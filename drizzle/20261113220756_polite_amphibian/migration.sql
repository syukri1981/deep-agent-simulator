CREATE TABLE `finance_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`category` text DEFAULT 'other' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`amount_minor` integer DEFAULT 0 NOT NULL,
	`incurred_on` text NOT NULL,
	`created_by_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_finance_entries_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_finance_entries_created_by_id_agents_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`agent_id` integer NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`href` text DEFAULT '/' NOT NULL,
	`project_id` integer,
	`source_table` text DEFAULT '' NOT NULL,
	`source_id` integer,
	`dedupe_key` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`read_at` integer,
	`dismissed_at` integer,
	CONSTRAINT `fk_notifications_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_notifications_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `project_budgets` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`budget_minor` integer DEFAULT 0 NOT NULL,
	`rate_per_point_minor` integer DEFAULT 0 NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`updated_by_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_project_budgets_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_project_budgets_updated_by_id_agents_id_fk` FOREIGN KEY (`updated_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `finance_entries_project_idx` ON `finance_entries` (`project_id`,`incurred_on`);--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_agent_dedupe_idx` ON `notifications` (`agent_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `notifications_agent_state_idx` ON `notifications` (`agent_id`,`dismissed_at`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_budgets_project_idx` ON `project_budgets` (`project_id`);