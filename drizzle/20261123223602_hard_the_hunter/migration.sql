CREATE TABLE `tool_approvals` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`request_id` text NOT NULL,
	`token_hash` text NOT NULL UNIQUE,
	`decision` text NOT NULL,
	`authenticated_approver_id` integer,
	`approver_name_snapshot` text DEFAULT '' NOT NULL,
	`channel_evidence` text,
	`expires_at` integer NOT NULL,
	`decided_at` integer,
	`arguments_hash_at_decision` text NOT NULL,
	CONSTRAINT `fk_tool_approvals_request_id_tool_execution_requests_request_id_fk` FOREIGN KEY (`request_id`) REFERENCES `tool_execution_requests`(`request_id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_tool_approvals_authenticated_approver_id_agents_id_fk` FOREIGN KEY (`authenticated_approver_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `tool_execution_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`request_id` text NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`actor_id` integer,
	`actor_name_snapshot` text DEFAULT '' NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`arguments_hash` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_tool_execution_events_request_id_tool_execution_requests_request_id_fk` FOREIGN KEY (`request_id`) REFERENCES `tool_execution_requests`(`request_id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_tool_execution_events_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `tool_execution_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`request_id` text NOT NULL UNIQUE,
	`tool_name` text NOT NULL,
	`tool_version` integer NOT NULL,
	`arguments_json` text NOT NULL,
	`arguments_hash` text NOT NULL,
	`principal_agent_id` integer,
	`principal_name_snapshot` text DEFAULT 'System' NOT NULL,
	`principal_source` text NOT NULL,
	`source` text NOT NULL,
	`idempotency_key` text NOT NULL UNIQUE,
	`status` text DEFAULT 'received' NOT NULL,
	`policy_version` integer DEFAULT 1 NOT NULL,
	`result_json` text,
	`error_category` text,
	`error_detail` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`completed_at` integer,
	CONSTRAINT `fk_tool_execution_requests_principal_agent_id_agents_id_fk` FOREIGN KEY (`principal_agent_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tool_approval_request_unique_idx` ON `tool_approvals` (`request_id`);--> statement-breakpoint
CREATE INDEX `tool_events_request_idx` ON `tool_execution_events` (`request_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `tool_req_status_idx` ON `tool_execution_requests` (`status`);--> statement-breakpoint
CREATE INDEX `tool_req_tool_idx` ON `tool_execution_requests` (`tool_name`,`tool_version`);--> statement-breakpoint
CREATE INDEX `tool_req_principal_idx` ON `tool_execution_requests` (`principal_agent_id`);