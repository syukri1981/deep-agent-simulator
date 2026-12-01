CREATE TABLE `agent_swarm_mappings` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`employee_account_id` integer NOT NULL,
	`ratih_agent_id` integer NOT NULL,
	`swarm_agent_id` text NOT NULL,
	`role` text DEFAULT 'worker' NOT NULL,
	`model_label` text DEFAULT '' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_agent_swarm_mappings_employee_account_id_employee_accounts_id_fk` FOREIGN KEY (`employee_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_agent_swarm_mappings_ratih_agent_id_agents_id_fk` FOREIGN KEY (`ratih_agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `employee_workstation_preferences` (
	`employee_account_id` integer PRIMARY KEY,
	`show_tasks` integer DEFAULT true NOT NULL,
	`show_management` integer DEFAULT true NOT NULL,
	`show_email` integer DEFAULT true NOT NULL,
	`show_swarm` integer DEFAULT true NOT NULL,
	`notification_threshold` text DEFAULT 'all' NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_employee_workstation_preferences_employee_account_id_employee_accounts_id_fk` FOREIGN KEY (`employee_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `orchestration_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`actor_employee_account_id` integer NOT NULL,
	`actor_ratih_agent_id` integer NOT NULL,
	`target_ratih_agent_id` integer NOT NULL,
	`external_task_id` text,
	`action` text NOT NULL,
	`outcome` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_orchestration_events_actor_employee_account_id_employee_accounts_id_fk` FOREIGN KEY (`actor_employee_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_orchestration_events_actor_ratih_agent_id_agents_id_fk` FOREIGN KEY (`actor_ratih_agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_orchestration_events_target_ratih_agent_id_agents_id_fk` FOREIGN KEY (`target_ratih_agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_swarm_mapping_external_unique_idx` ON `agent_swarm_mappings` (`swarm_agent_id`);--> statement-breakpoint
CREATE INDEX `agent_swarm_mapping_employee_idx` ON `agent_swarm_mappings` (`employee_account_id`,`is_active`);--> statement-breakpoint
CREATE INDEX `agent_swarm_mapping_ratih_idx` ON `agent_swarm_mappings` (`ratih_agent_id`,`is_active`);--> statement-breakpoint
CREATE INDEX `orchestration_events_actor_idx` ON `orchestration_events` (`actor_employee_account_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `orchestration_events_target_idx` ON `orchestration_events` (`target_ratih_agent_id`,`created_at`);