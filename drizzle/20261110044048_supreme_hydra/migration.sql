CREATE TABLE `agent_skills` (
	`agent_id` integer NOT NULL,
	`skill_id` integer NOT NULL,
	CONSTRAINT `agent_skills_pk` PRIMARY KEY(`agent_id`, `skill_id`),
	CONSTRAINT `fk_agent_skills_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_agent_skills_skill_id_skills_id_fk` FOREIGN KEY (`skill_id`) REFERENCES `skills`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `agents` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`title` text NOT NULL,
	`tier` text NOT NULL,
	`department` text DEFAULT '' NOT NULL,
	`room` text NOT NULL,
	`desk_index` integer DEFAULT 0 NOT NULL,
	`model_id` integer,
	`persona` text DEFAULT '' NOT NULL,
	`accent` text DEFAULT '#4fcb9b' NOT NULL,
	`is_owner` integer DEFAULT false NOT NULL,
	`shift_start_min` integer DEFAULT 540 NOT NULL,
	`break_start_min` integer DEFAULT 780 NOT NULL,
	`work_minutes` integer DEFAULT 540 NOT NULL,
	`break_minutes` integer DEFAULT 60 NOT NULL,
	`overtime_minutes` integer DEFAULT 0 NOT NULL,
	`lunch_venue` text DEFAULT 'cafeteria' NOT NULL,
	`breakfast` integer DEFAULT true NOT NULL,
	`smoker` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_agents_model_id_ai_models_id_fk` FOREIGN KEY (`model_id`) REFERENCES `ai_models`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `ai_models` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`label` text NOT NULL,
	`provider` text NOT NULL,
	`model_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `assistant_settings` (
	`key` text PRIMARY KEY,
	`value` text DEFAULT '' NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `chat_memories` (
	`session_id` text NOT NULL,
	`agent_id` integer NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `chat_memories_pk` PRIMARY KEY(`session_id`, `agent_id`),
	CONSTRAINT `fk_chat_memories_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`session_id` text NOT NULL,
	`agent_id` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`source` text DEFAULT 'user' NOT NULL,
	`source_label` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_chat_messages_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `dress_code_days` (
	`date` text PRIMARY KEY,
	`label` text NOT NULL,
	`style` text DEFAULT 'standard' NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `project_members` (
	`project_id` integer NOT NULL,
	`agent_id` integer NOT NULL,
	CONSTRAINT `project_members_pk` PRIMARY KEY(`project_id`, `agent_id`),
	CONSTRAINT `fk_project_members_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_project_members_agent_id_agents_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`lead_id` integer,
	`start_date` text NOT NULL,
	`due_date` text NOT NULL,
	`standup_min` integer DEFAULT 570 NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	CONSTRAINT `fk_projects_lead_id_agents_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `scrum_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`held_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`summary` text NOT NULL,
	`entries` text DEFAULT '[]' NOT NULL,
	`source` text DEFAULT 'local' NOT NULL,
	`source_label` text DEFAULT '' NOT NULL,
	CONSTRAINT `fk_scrum_notes_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `skills` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL UNIQUE,
	`category` text DEFAULT 'General' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`assignee_id` integer,
	`title` text NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	`points` integer DEFAULT 3 NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT `fk_tasks_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tasks_assignee_id_agents_id_fk` FOREIGN KEY (`assignee_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `visitors` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`full_name` text NOT NULL,
	`company` text DEFAULT '' NOT NULL,
	`purpose` text NOT NULL,
	`host_id` integer,
	`badge_code` text NOT NULL,
	`checked_in_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`checked_out_at` integer,
	CONSTRAINT `fk_visitors_host_id_agents_id_fk` FOREIGN KEY (`host_id`) REFERENCES `agents`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `chat_session_idx` ON `chat_messages` (`session_id`,`agent_id`);--> statement-breakpoint
CREATE INDEX `scrum_project_idx` ON `scrum_notes` (`project_id`);--> statement-breakpoint
CREATE INDEX `tasks_project_idx` ON `tasks` (`project_id`);