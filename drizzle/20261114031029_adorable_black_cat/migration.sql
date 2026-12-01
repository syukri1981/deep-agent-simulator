CREATE TABLE `chat_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`session_id` text NOT NULL,
	`agent_id` integer NOT NULL,
	`owner_id` integer,
	`title` text DEFAULT '' NOT NULL,
	`steer` text DEFAULT '' NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_chat_sessions_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_chat_sessions_owner_id_agents_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_session_key` ON `chat_sessions` (`session_id`);--> statement-breakpoint
CREATE INDEX `chat_session_owner_idx` ON `chat_sessions` (`owner_id`,`agent_id`);--> statement-breakpoint
CREATE INDEX `chat_session_archived_idx` ON `chat_sessions` (`archived_at`);