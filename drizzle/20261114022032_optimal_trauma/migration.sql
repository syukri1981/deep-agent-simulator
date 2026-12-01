ALTER TABLE `context_documents` ADD `author_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `finance_entries` ADD `created_by_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `meetings` ADD `caller_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_activity` ADD `actor_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_status_requests` ADD `requested_by_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_status_requests` ADD `target_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_status_requests` ADD `resolved_by_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `scrum_notes` ADD `lead_name` text DEFAULT '' NOT NULL;