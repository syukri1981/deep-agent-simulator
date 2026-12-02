CREATE TABLE `agent_long_term_memories` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`scope_type` text NOT NULL,
	`scope_key` text NOT NULL,
	`path` text NOT NULL,
	`version` integer NOT NULL,
	`content` text NOT NULL,
	`content_sha256` text NOT NULL,
	`byte_length` integer NOT NULL,
	`audience` text NOT NULL,
	`author_agent_id` integer NOT NULL,
	`source_thread_id` text NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_agent_long_term_memories_author_agent_id_agents_id_fk` FOREIGN KEY (`author_agent_id`) REFERENCES `agents`(`id`)
);
--> statement-breakpoint
CREATE TABLE `sdlc_artifacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`phase` text NOT NULL,
	`path` text NOT NULL,
	`version` integer NOT NULL,
	`content` text NOT NULL,
	`content_sha256` text NOT NULL,
	`byte_length` integer NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`author_agent_id` integer NOT NULL,
	`source_thread_id` text NOT NULL,
	`published_report_id` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_sdlc_artifacts_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`),
	CONSTRAINT `fk_sdlc_artifacts_author_agent_id_agents_id_fk` FOREIGN KEY (`author_agent_id`) REFERENCES `agents`(`id`),
	CONSTRAINT `fk_sdlc_artifacts_published_report_id_project_reports_id_fk` FOREIGN KEY (`published_report_id`) REFERENCES `project_reports`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_long_term_memories_version_idx` ON `agent_long_term_memories` (`scope_type`,`scope_key`,`path`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `sdlc_artifacts_version_idx` ON `sdlc_artifacts` (`project_id`,`phase`,`path`,`version`);