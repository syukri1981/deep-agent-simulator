CREATE TABLE `phase_gate_decisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`project_id` integer NOT NULL,
	`phase` text NOT NULL,
	`decision` text NOT NULL,
	`evidence_digest` text NOT NULL,
	`criteria_method` text NOT NULL,
	`evaluation_json` text NOT NULL,
	`reviewer_agent_id` integer,
	`reviewer_name` text,
	`reviewer_model_json` text,
	`actor_user_id` integer NOT NULL,
	`actor_agent_id` integer NOT NULL,
	`actor_username` text NOT NULL,
	`actor_name` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`supersedes_id` integer,
	CONSTRAINT `fk_phase_gate_decisions_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`),
	CONSTRAINT `fk_phase_gate_decisions_reviewer_agent_id_agents_id_fk` FOREIGN KEY (`reviewer_agent_id`) REFERENCES `agents`(`id`),
	CONSTRAINT `fk_phase_gate_decisions_actor_user_id_auth_users_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `auth_users`(`id`),
	CONSTRAINT `fk_phase_gate_decisions_actor_agent_id_agents_id_fk` FOREIGN KEY (`actor_agent_id`) REFERENCES `agents`(`id`)
);
--> statement-breakpoint
CREATE TABLE `phase_risk_acceptances` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`entry_type` text NOT NULL,
	`revokes_acceptance_id` integer,
	`project_id` integer NOT NULL,
	`phase` text NOT NULL,
	`evidence_digest` text NOT NULL,
	`verdict` text NOT NULL,
	`criterion_id` text NOT NULL,
	`scope_json` text NOT NULL,
	`reason` text NOT NULL,
	`actor_user_id` integer NOT NULL,
	`actor_agent_id` integer NOT NULL,
	`actor_username` text NOT NULL,
	`actor_name` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	CONSTRAINT `fk_phase_risk_acceptances_revokes_acceptance_id_phase_risk_acceptances_id_fk` FOREIGN KEY (`revokes_acceptance_id`) REFERENCES `phase_risk_acceptances`(`id`),
	CONSTRAINT `fk_phase_risk_acceptances_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`),
	CONSTRAINT `fk_phase_risk_acceptances_actor_user_id_auth_users_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `auth_users`(`id`),
	CONSTRAINT `fk_phase_risk_acceptances_actor_agent_id_agents_id_fk` FOREIGN KEY (`actor_agent_id`) REFERENCES `agents`(`id`)
);
--> statement-breakpoint
CREATE INDEX `phase_gate_decisions_project_phase_idx` ON `phase_gate_decisions` (`project_id`,`phase`);--> statement-breakpoint
CREATE INDEX `phase_gate_decisions_digest_idx` ON `phase_gate_decisions` (`project_id`,`phase`,`evidence_digest`);--> statement-breakpoint
CREATE UNIQUE INDEX `phase_gate_decisions_supersedes_idx` ON `phase_gate_decisions` (`supersedes_id`);--> statement-breakpoint
CREATE INDEX `phase_risk_acceptances_project_phase_idx` ON `phase_risk_acceptances` (`project_id`,`phase`);--> statement-breakpoint
CREATE INDEX `phase_risk_acceptances_digest_idx` ON `phase_risk_acceptances` (`project_id`,`phase`,`evidence_digest`);--> statement-breakpoint
CREATE UNIQUE INDEX `phase_risk_acceptances_revokes_once_idx` ON `phase_risk_acceptances` (`revokes_acceptance_id`);