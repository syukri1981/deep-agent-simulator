CREATE TABLE `chat_feedback` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`session_id` text NOT NULL,
	`agent_id` integer,
	`message_id` integer,
	`owner_id` integer,
	`kind` text NOT NULL,
	`target_kind` text DEFAULT '' NOT NULL,
	`target_ref` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`archived_at` integer,
	CONSTRAINT `fk_chat_feedback_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_chat_feedback_message_id_chat_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_chat_feedback_owner_id_agents_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `chat_feedback_owner_created_idx` ON `chat_feedback` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `chat_feedback_message_idx` ON `chat_feedback` (`session_id`,`message_id`);--> statement-breakpoint
CREATE INDEX `chat_feedback_kind_created_idx` ON `chat_feedback` (`kind`,`created_at`);