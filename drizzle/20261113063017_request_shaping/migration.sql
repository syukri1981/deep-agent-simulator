ALTER TABLE `ai_models` ADD `key_slot` text;--> statement-breakpoint
ALTER TABLE `ai_models` ADD `headers` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `ai_models` ADD `user_agent` text DEFAULT '' NOT NULL;