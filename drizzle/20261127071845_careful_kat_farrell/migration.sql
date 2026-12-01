CREATE TABLE `employee_fallback_tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`created_by_account_id` integer NOT NULL,
	`created_by_ratih_agent_id` integer NOT NULL,
	`assigned_account_id` integer NOT NULL,
	`assigned_ratih_agent_id` integer NOT NULL,
	`department` text NOT NULL,
	`title` text NOT NULL,
	`details` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`employee_response` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`acknowledged_at` integer,
	`completed_at` integer,
	CONSTRAINT `fk_employee_fallback_tasks_created_by_account_id_employee_accounts_id_fk` FOREIGN KEY (`created_by_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_employee_fallback_tasks_created_by_ratih_agent_id_agents_id_fk` FOREIGN KEY (`created_by_ratih_agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_employee_fallback_tasks_assigned_account_id_employee_accounts_id_fk` FOREIGN KEY (`assigned_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_employee_fallback_tasks_assigned_ratih_agent_id_agents_id_fk` FOREIGN KEY (`assigned_ratih_agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `employee_fallback_assigned_idx` ON `employee_fallback_tasks` (`assigned_account_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `employee_fallback_department_idx` ON `employee_fallback_tasks` (`department`,`status`,`created_at`);