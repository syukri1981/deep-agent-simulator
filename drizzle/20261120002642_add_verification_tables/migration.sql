CREATE TABLE `verification_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`target_ref` text NOT NULL,
	`target_name` text NOT NULL,
	`lane` text DEFAULT 'web' NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_verification_links_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `verification_snapshot_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`snapshot_id` integer NOT NULL,
	`run_ref` text NOT NULL,
	`workflow_ref` text NOT NULL,
	`executor` text NOT NULL,
	`run_verdict` text NOT NULL,
	`status_counts_json` text DEFAULT '{"passed":0,"failed":0,"warning":0,"needsReview":0,"skipped":0,"error":0}' NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	CONSTRAINT `fk_verification_snapshot_runs_snapshot_id_verification_snapshots_id_fk` FOREIGN KEY (`snapshot_id`) REFERENCES `verification_snapshots`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `verification_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`link_id` integer NOT NULL,
	`fetched_at` integer NOT NULL,
	`contract_version` text DEFAULT 'radof-verification.v1' NOT NULL,
	`source_version` text DEFAULT '' NOT NULL,
	`target_ref` text NOT NULL,
	`target_name` text NOT NULL,
	`target_surface` text DEFAULT 'web' NOT NULL,
	`coverage_json` text DEFAULT '{"requirementDocs":0,"requirements":0,"cases":0,"casesTraced":0,"workflows":0,"workflowsRun":0}' NOT NULL,
	`truncated_json` text DEFAULT '{"workflows":false,"runs":false,"runsOmitted":0}' NOT NULL,
	`runs_omitted` integer DEFAULT 0 NOT NULL,
	`verdict` text NOT NULL,
	`verdict_method` text DEFAULT 'radof-verification.v1' NOT NULL,
	`evidence_digest` text DEFAULT '' NOT NULL,
	`actor_id` integer,
	`actor_name` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_verification_snapshots_link_id_verification_links_id_fk` FOREIGN KEY (`link_id`) REFERENCES `verification_links`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_verification_snapshots_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `verification_links_project_idx` ON `verification_links` (`project_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `verification_links_project_target_idx` ON `verification_links` (`project_id`,`target_ref`);--> statement-breakpoint
CREATE INDEX `verification_snapshot_runs_snapshot_idx` ON `verification_snapshot_runs` (`snapshot_id`);--> statement-breakpoint
CREATE INDEX `verification_snapshots_link_idx` ON `verification_snapshots` (`link_id`,`fetched_at`);