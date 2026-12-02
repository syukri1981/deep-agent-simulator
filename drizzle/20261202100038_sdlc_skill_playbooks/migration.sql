ALTER TABLE `skills` ADD `slug` text;--> statement-breakpoint
ALTER TABLE `skills` ADD `playbook_markdown` text;--> statement-breakpoint
ALTER TABLE `skills` ADD `recommended_tools` text;--> statement-breakpoint
ALTER TABLE `skills` ADD `sdlc_phases` text;--> statement-breakpoint
ALTER TABLE `skills` ADD `playbook_audience` text;--> statement-breakpoint
CREATE UNIQUE INDEX `skills_slug_idx` ON `skills` (`slug`);