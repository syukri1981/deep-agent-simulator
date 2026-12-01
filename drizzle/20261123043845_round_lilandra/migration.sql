CREATE TABLE `auth_sessions` (
	`id` text PRIMARY KEY,
	`user_id` integer NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`user_agent_hash` text DEFAULT '' NOT NULL,
	CONSTRAINT `fk_auth_sessions_user_id_auth_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `auth_users` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`agent_id` integer,
	`enterprise_name` text DEFAULT 'RADOF-Ai' NOT NULL,
	`username` text NOT NULL UNIQUE,
	`password_hash` text NOT NULL,
	`password_salt` text NOT NULL,
	`must_change_password` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`is_operator` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`last_sign_in_at` integer,
	CONSTRAINT `fk_auth_users_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `visitors` ADD `gender` text DEFAULT 'neutral' NOT NULL;--> statement-breakpoint
ALTER TABLE `visitors` ADD `access_code` text;--> statement-breakpoint
ALTER TABLE `visitors` ADD `access_expires_at` integer;--> statement-breakpoint
ALTER TABLE `visitors` ADD `last_tour_at` integer;--> statement-breakpoint
CREATE INDEX `auth_sessions_user_idx` ON `auth_sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `auth_sessions_expires_idx` ON `auth_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `auth_users_agent_idx` ON `auth_users` (`agent_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `auth_users_single_operator_idx` ON `auth_users` (`is_operator`) WHERE "auth_users"."is_operator" = 1;--> statement-breakpoint
CREATE UNIQUE INDEX `visitors_access_code_unique_idx` ON `visitors` (`access_code`);