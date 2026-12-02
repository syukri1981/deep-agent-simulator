CREATE TABLE `deepagent_checkpoint_writes` (
	`thread_id` text NOT NULL,
	`checkpoint_ns` text DEFAULT '' NOT NULL,
	`checkpoint_id` text NOT NULL,
	`task_id` text NOT NULL,
	`idx` integer NOT NULL,
	`channel` text NOT NULL,
	`type` text NOT NULL,
	`value_json` text NOT NULL,
	CONSTRAINT `deepagent_checkpoint_writes_pk` PRIMARY KEY(`thread_id`, `checkpoint_ns`, `checkpoint_id`, `task_id`, `idx`)
);
--> statement-breakpoint
CREATE TABLE `deepagent_checkpoints` (
	`thread_id` text NOT NULL,
	`checkpoint_ns` text DEFAULT '' NOT NULL,
	`checkpoint_id` text NOT NULL,
	`parent_checkpoint_id` text,
	`type` text NOT NULL,
	`checkpoint_json` text NOT NULL,
	`metadata_json` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `deepagent_checkpoints_pk` PRIMARY KEY(`thread_id`, `checkpoint_ns`, `checkpoint_id`)
);
--> statement-breakpoint
CREATE TABLE `deepagent_continuations` (
	`id` text PRIMARY KEY,
	`thread_id` text NOT NULL,
	`run_id` text NOT NULL,
	`session_id` text NOT NULL,
	`agent_id` integer NOT NULL,
	`tool_request_id` text NOT NULL,
	`principal_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`argument_hash` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`worker_id` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`error_detail` text,
	`claimed_at` integer,
	`completed_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deepagent_offloads` (
	`sha256` text PRIMARY KEY,
	`session_id` text NOT NULL,
	`principal_id` text NOT NULL,
	`content_type` text DEFAULT 'text/plain' NOT NULL,
	`byte_length` integer NOT NULL,
	`content` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `deepagent_checkpoints_thread_ns_idx` ON `deepagent_checkpoints` (`thread_id`,`checkpoint_ns`,`created_at`);--> statement-breakpoint
CREATE INDEX `deepagent_continuations_status_idx` ON `deepagent_continuations` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `deepagent_continuations_req_idx` ON `deepagent_continuations` (`tool_request_id`);--> statement-breakpoint
CREATE INDEX `deepagent_offloads_session_idx` ON `deepagent_offloads` (`session_id`,`created_at`);