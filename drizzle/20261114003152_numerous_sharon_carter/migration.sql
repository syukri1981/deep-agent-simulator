CREATE TABLE `audit_archive_marks` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`run_id` integer NOT NULL,
	`source` text NOT NULL,
	`source_id` integer NOT NULL,
	`archived_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_audit_archive_marks_run_id_audit_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `audit_runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `audit_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`kind` text DEFAULT 'archive' NOT NULL,
	`window_days` integer DEFAULT 0 NOT NULL,
	`cutoff_at` integer NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`actor_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_audit_runs_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_archive_marks_unique_idx` ON `audit_archive_marks` (`source`,`source_id`);--> statement-breakpoint
CREATE INDEX `audit_archive_marks_run_idx` ON `audit_archive_marks` (`run_id`);--> statement-breakpoint
CREATE INDEX `audit_runs_created_idx` ON `audit_runs` (`created_at`);