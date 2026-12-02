CREATE TABLE `agent_scratch_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`thread_id` text NOT NULL,
	`principal_id` integer NOT NULL,
	`path` text NOT NULL,
	`content` text NOT NULL,
	`content_sha256` text NOT NULL,
	`byte_length` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_agent_scratch_files_principal_id_agents_id_fk` FOREIGN KEY (`principal_id`) REFERENCES `agents`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_scratch_files_scope_path_idx` ON `agent_scratch_files` (`thread_id`,`principal_id`,`path`);--> statement-breakpoint
CREATE INDEX `agent_scratch_files_expires_at_idx` ON `agent_scratch_files` (`expires_at`);