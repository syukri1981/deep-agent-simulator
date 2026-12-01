CREATE TABLE `project_activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`actor_id` integer,
	`action` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_project_activity_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_project_activity_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `project_phases` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`phase` text NOT NULL,
	`position` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`owner_id` integer,
	`started_at` integer,
	`completed_at` integer,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_project_phases_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_project_phases_owner_id_agents_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `project_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`phase` text NOT NULL,
	`kind` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`source` text DEFAULT 'local' NOT NULL,
	`source_label` text DEFAULT '' NOT NULL,
	`author_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_project_reports_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_project_reports_author_id_agents_id_fk` FOREIGN KEY (`author_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `project_status_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`requested_by_id` integer,
	`target_id` integer,
	`note` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`resolved_at` integer,
	`resolved_by_id` integer,
	CONSTRAINT `fk_project_status_requests_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_project_status_requests_requested_by_id_agents_id_fk` FOREIGN KEY (`requested_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_project_status_requests_target_id_agents_id_fk` FOREIGN KEY (`target_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_project_status_requests_resolved_by_id_agents_id_fk` FOREIGN KEY (`resolved_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `priority_level` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `kind` text DEFAULT 'feature' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `archived_at` integer;--> statement-breakpoint
CREATE INDEX `project_activity_project_idx` ON `project_activity` (`project_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `project_phases_project_phase_idx` ON `project_phases` (`project_id`,`phase`);--> statement-breakpoint
CREATE INDEX `project_reports_project_idx` ON `project_reports` (`project_id`,`phase`);--> statement-breakpoint
CREATE INDEX `project_status_requests_project_idx` ON `project_status_requests` (`project_id`);
--> statement-breakpoint
-- Existing projects keep their label; derive the numeric level from it.
UPDATE `projects` SET `priority_level` = 1 WHERE `priority` = 'high';
--> statement-breakpoint
UPDATE `projects` SET `priority_level` = 5 WHERE `priority` = 'low';
