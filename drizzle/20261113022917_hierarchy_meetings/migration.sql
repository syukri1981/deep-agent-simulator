CREATE TABLE `meetings` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`kind` text DEFAULT 'discussion' NOT NULL,
	`topic` text DEFAULT '' NOT NULL,
	`caller_id` integer NOT NULL,
	`participant_ids` text DEFAULT '[]' NOT NULL,
	`agenda` text NOT NULL,
	`transcript` text DEFAULT '[]' NOT NULL,
	`source` text DEFAULT 'local' NOT NULL,
	`source_label` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_meetings_caller_id_agents_id_fk` FOREIGN KEY (`caller_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `agents` ADD `rank` text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
CREATE INDEX `meetings_caller_idx` ON `meetings` (`caller_id`);--> statement-breakpoint
CREATE INDEX `meetings_created_idx` ON `meetings` (`created_at`);