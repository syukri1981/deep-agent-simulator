CREATE TABLE `agent_async_task_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`task_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`event` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_agent_async_task_events_task_id_agent_async_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `agent_async_tasks`(`id`)
);
--> statement-breakpoint
CREATE TABLE `agent_async_tasks` (
	`id` text PRIMARY KEY,
	`kind` text DEFAULT 'task' NOT NULL,
	`parent_key` text NOT NULL,
	`launch_key` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`body_hash` text NOT NULL,
	`project_id` integer,
	`parent_agent_id` integer,
	`child_agent_id` integer,
	`external_task_id` text,
	`status` text NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 3 NOT NULL,
	`deadline_at` integer NOT NULL,
	`claim_token` text,
	`claim_expires_at` integer,
	`error_code` text,
	`resume_status` text DEFAULT 'none' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_async_task_events_sequence_idx` ON `agent_async_task_events` (`task_id`,`sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_async_tasks_launch_idx` ON `agent_async_tasks` (`parent_key`,`launch_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_async_tasks_idempotency_idx` ON `agent_async_tasks` (`parent_key`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_async_tasks_external_id_idx` ON `agent_async_tasks` (`external_task_id`);--> statement-breakpoint
CREATE INDEX `agent_async_tasks_reconcile_idx` ON `agent_async_tasks` (`kind`,`status`,`deadline_at`);