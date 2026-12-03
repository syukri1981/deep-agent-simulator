CREATE TABLE `agent_cost_postings` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`posting_key` text NOT NULL,
	`entry_kind` text DEFAULT 'cost' NOT NULL,
	`promotes_posting_key` text,
	`call_id` text NOT NULL,
	`project_id` integer,
	`agent_task_id` text,
	`run_id` text,
	`delegation_run_id` text,
	`provider` text NOT NULL,
	`model_id` text NOT NULL,
	`pricing_id` integer,
	`amount_minor` integer,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`method` text NOT NULL,
	`confidence` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `model_pricing` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`provider` text NOT NULL,
	`model_id` text NOT NULL,
	`currency` text DEFAULT 'IDR' NOT NULL,
	`input_per_million_minor` integer NOT NULL,
	`output_per_million_minor` integer NOT NULL,
	`effective_from` integer NOT NULL,
	`effective_to` integer,
	`source_label` text DEFAULT '' NOT NULL,
	`created_by_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_model_pricing_created_by_id_agents_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `ai_calls` ADD `delegation_run_id` text;--> statement-breakpoint
ALTER TABLE `ai_calls` ADD `agent_task_id` text;--> statement-breakpoint
ALTER TABLE `ai_calls` ADD `run_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `agent_cost_postings_key_idx` ON `agent_cost_postings` (`posting_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_cost_postings_promotes_idx` ON `agent_cost_postings` (`promotes_posting_key`);--> statement-breakpoint
CREATE INDEX `agent_cost_postings_call_idx` ON `agent_cost_postings` (`call_id`);--> statement-breakpoint
CREATE INDEX `agent_cost_postings_project_idx` ON `agent_cost_postings` (`project_id`,`entry_kind`);--> statement-breakpoint
CREATE INDEX `model_pricing_model_idx` ON `model_pricing` (`provider`,`model_id`);