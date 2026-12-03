CREATE TABLE `cr_workflow_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`cr_key` text NOT NULL,
	`issue_number` integer NOT NULL,
	`project_id` integer NOT NULL,
	`sequence` integer NOT NULL,
	`stage` text NOT NULL,
	`event_type` text NOT NULL,
	`actor_kind` text NOT NULL,
	`actor_user_id` integer,
	`actor_agent_id` integer,
	`plan_path` text,
	`plan_sha256` text,
	`pr_head_sha` text,
	`detail_json` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_cr_workflow_events_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`),
	CONSTRAINT `fk_cr_workflow_events_actor_user_id_auth_users_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `auth_users`(`id`),
	CONSTRAINT `fk_cr_workflow_events_actor_agent_id_agents_id_fk` FOREIGN KEY (`actor_agent_id`) REFERENCES `agents`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cr_workflow_events_cr_seq_idx` ON `cr_workflow_events` (`cr_key`,`sequence`);--> statement-breakpoint
CREATE INDEX `cr_workflow_events_project_stage_idx` ON `cr_workflow_events` (`project_id`,`stage`);