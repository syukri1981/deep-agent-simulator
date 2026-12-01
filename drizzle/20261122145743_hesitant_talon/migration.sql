CREATE TABLE `ai_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`call_id` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`provider` text NOT NULL,
	`model_id` text NOT NULL,
	`workflow` text DEFAULT 'chat' NOT NULL,
	`actor_id` integer,
	`actor_name` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'error' NOT NULL,
	`error_category` text,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`provider_request_id` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_read_tokens` integer,
	`cache_creation_tokens` integer,
	`total_tokens` integer,
	`usage_source` text DEFAULT 'missing' NOT NULL,
	`usage_raw_json` text,
	`request_bytes` integer DEFAULT 0 NOT NULL,
	`response_bytes` integer DEFAULT 0 NOT NULL,
	`request_hash` text DEFAULT '' NOT NULL,
	`request_headers_json` text,
	`response_headers_json` text,
	`request_body` text,
	`response_body` text,
	`body_captured` integer DEFAULT false NOT NULL,
	`body_truncated` integer DEFAULT false NOT NULL,
	`prompt_components_json` text,
	`archived_at` integer,
	CONSTRAINT `fk_ai_calls_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_calls_call_id_idx` ON `ai_calls` (`call_id`);--> statement-breakpoint
CREATE INDEX `ai_calls_created_idx` ON `ai_calls` (`created_at`);--> statement-breakpoint
CREATE INDEX `ai_calls_provider_idx` ON `ai_calls` (`provider`);--> statement-breakpoint
CREATE INDEX `ai_calls_workflow_idx` ON `ai_calls` (`workflow`);--> statement-breakpoint
CREATE INDEX `ai_calls_actor_idx` ON `ai_calls` (`actor_id`);--> statement-breakpoint
CREATE INDEX `ai_calls_status_idx` ON `ai_calls` (`status`);