CREATE TABLE `revenue_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`stream` text DEFAULT 'other' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`amount_minor` integer DEFAULT 0 NOT NULL,
	`recognised_on` text NOT NULL,
	`created_by_id` integer,
	`created_by_name` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_revenue_entries_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_revenue_entries_created_by_id_agents_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `revenue_entries_project_idx` ON `revenue_entries` (`project_id`,`recognised_on`);