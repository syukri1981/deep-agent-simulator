CREATE TABLE `employee_account_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`employee_account_id` integer NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_employee_account_events_employee_account_id_employee_accounts_id_fk` FOREIGN KEY (`employee_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `employee_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`agent_id` integer NOT NULL,
	`employee_id` text NOT NULL,
	`full_name` text NOT NULL,
	`gender` text DEFAULT 'neutral' NOT NULL,
	`department` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`shirt_color` text DEFAULT '#3b82f6' NOT NULL,
	`hair_color` text DEFAULT '#352922' NOT NULL,
	`accent` text DEFAULT '#4fcb9b' NOT NULL,
	`password_hash` text NOT NULL,
	`password_salt` text NOT NULL,
	`must_change_password` integer DEFAULT true NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_by_id` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`last_sign_in_at` integer,
	CONSTRAINT `fk_employee_accounts_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_employee_accounts_created_by_id_agents_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `employee_sessions` (
	`id` text PRIMARY KEY,
	`employee_account_id` integer NOT NULL,
	`user_agent_hash` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT `fk_employee_sessions_employee_account_id_employee_accounts_id_fk` FOREIGN KEY (`employee_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `chat_sessions` ADD `employee_account_id` integer REFERENCES employee_accounts(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `chat_session_employee_idx` ON `chat_sessions` (`employee_account_id`,`agent_id`);--> statement-breakpoint
CREATE INDEX `employee_events_account_idx` ON `employee_account_events` (`employee_account_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `employee_accounts_employee_id_unique` ON `employee_accounts` (`employee_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `employee_accounts_agent_unique` ON `employee_accounts` (`agent_id`);--> statement-breakpoint
CREATE INDEX `employee_accounts_active_idx` ON `employee_accounts` (`is_active`);--> statement-breakpoint
CREATE INDEX `employee_sessions_account_idx` ON `employee_sessions` (`employee_account_id`);--> statement-breakpoint
CREATE INDEX `employee_sessions_expires_idx` ON `employee_sessions` (`expires_at`);