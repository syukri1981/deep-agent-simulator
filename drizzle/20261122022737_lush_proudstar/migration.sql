CREATE TABLE `enterprise_resets` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`mode` text NOT NULL,
	`scope` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`actor_id` integer,
	`actor_name` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_enterprise_resets_actor_id_agents_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `enterprise_resets_created_idx` ON `enterprise_resets` (`created_at`);