CREATE TABLE `approval_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`token` text NOT NULL UNIQUE,
	`action` text NOT NULL,
	`description` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`project_id` integer,
	`actor_id` integer,
	`actor_name` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`resolved_at` integer,
	`resolved_by_id` integer,
	`resolved_by_name` text DEFAULT '' NOT NULL,
	`channel` text NOT NULL,
	`channel_ref` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_approval_requests_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_approval_requests_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_approval_requests_resolved_by_id_agents_id_fk` FOREIGN KEY (`resolved_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `notification_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`channel` text NOT NULL,
	`recipient` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`href` text,
	`project_id` integer,
	`source_table` text,
	`source_id` integer,
	`dedupe_key` text NOT NULL,
	`status` text DEFAULT 'sent' NOT NULL,
	`error` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_notification_log_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `remote_execution_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`token` text NOT NULL UNIQUE,
	`action` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`project_id` integer,
	`actor_id` integer,
	`actor_name` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`result_json` text,
	`error` text,
	`channel` text NOT NULL,
	`channel_ref` text NOT NULL,
	`expires_at` integer NOT NULL,
	`completed_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_remote_execution_jobs_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_remote_execution_jobs_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `approval_requests_status_idx` ON `approval_requests` (`status`);--> statement-breakpoint
CREATE INDEX `approval_requests_token_idx` ON `approval_requests` (`token`);--> statement-breakpoint
CREATE INDEX `approval_requests_expires_idx` ON `approval_requests` (`expires_at`);--> statement-breakpoint
CREATE INDEX `notification_log_channel_idx` ON `notification_log` (`channel`);--> statement-breakpoint
CREATE INDEX `notification_log_dedupe_idx` ON `notification_log` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `notification_log_created_idx` ON `notification_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `remote_execution_jobs_status_idx` ON `remote_execution_jobs` (`status`);--> statement-breakpoint
CREATE INDEX `remote_execution_jobs_token_idx` ON `remote_execution_jobs` (`token`);--> statement-breakpoint
CREATE INDEX `remote_execution_jobs_expires_idx` ON `remote_execution_jobs` (`expires_at`);