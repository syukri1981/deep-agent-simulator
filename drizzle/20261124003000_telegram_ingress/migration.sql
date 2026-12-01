CREATE TABLE `tool_telegram_updates` (
	`update_id` text PRIMARY KEY,
	`user_id` integer NOT NULL,
	`chat_id` integer,
	`callback_query_id` text NOT NULL,
	`outcome` text DEFAULT 'received' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `tool_execution_requests` ADD `telegram_callback_ref_hash` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tool_req_telegram_ref_idx` ON `tool_execution_requests` (`telegram_callback_ref_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `tool_telegram_updates_callback_idx` ON `tool_telegram_updates` (`callback_query_id`);--> statement-breakpoint
CREATE INDEX `tool_telegram_updates_created_idx` ON `tool_telegram_updates` (`created_at`);