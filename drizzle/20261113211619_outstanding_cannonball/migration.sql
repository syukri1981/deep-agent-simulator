CREATE TABLE `context_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`audience` text DEFAULT 'staff' NOT NULL,
	`author_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_context_documents_author_id_agents_id_fk` FOREIGN KEY (`author_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `project_sprint_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`sprint_id` integer NOT NULL,
	`captured_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`remaining_points` integer DEFAULT 0 NOT NULL,
	`done_points` integer DEFAULT 0 NOT NULL,
	`source` text DEFAULT 'standup' NOT NULL,
	CONSTRAINT `fk_project_sprint_snapshots_sprint_id_project_sprints_id_fk` FOREIGN KEY (`sprint_id`) REFERENCES `project_sprints`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `project_sprints` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`sprint_number` integer NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`committed_points` integer DEFAULT 0 NOT NULL,
	`completed_points` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_project_sprints_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `skills` ADD `definition` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `context_documents_audience_idx` ON `context_documents` (`audience`);--> statement-breakpoint
CREATE INDEX `project_sprint_snapshots_sprint_idx` ON `project_sprint_snapshots` (`sprint_id`,`captured_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_sprints_project_number_idx` ON `project_sprints` (`project_id`,`sprint_number`);