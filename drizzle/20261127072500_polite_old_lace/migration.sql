ALTER TABLE `employee_workstation_preferences` ADD `room_size_meters` integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE `employee_workstation_preferences` ADD `fairy_count` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `employee_workstation_preferences` ADD `room_theme` text DEFAULT 'mint' NOT NULL;