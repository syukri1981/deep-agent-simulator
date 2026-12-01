ALTER TABLE `tool_execution_requests` ADD `approval_token_hash` text;--> statement-breakpoint
ALTER TABLE `tool_execution_requests` ADD `approval_reject_token_hash` text;--> statement-breakpoint
ALTER TABLE `tool_execution_requests` ADD `approval_expires_at` integer;--> statement-breakpoint
ALTER TABLE `tool_execution_requests` ADD `approval_channel` text;