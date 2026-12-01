CREATE TABLE `employee_presence` (
	`employee_account_id` integer PRIMARY KEY,
	`x` real NOT NULL,
	`z` real NOT NULL,
	`yaw` real NOT NULL,
	`moving` integer DEFAULT false NOT NULL,
	`bot_x` real NOT NULL,
	`bot_z` real NOT NULL,
	`bot_yaw` real NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_employee_presence_employee_account_id_employee_accounts_id_fk` FOREIGN KEY (`employee_account_id`) REFERENCES `employee_accounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `employee_presence_updated_idx` ON `employee_presence` (`updated_at`);