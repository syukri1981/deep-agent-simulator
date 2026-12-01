ALTER TABLE `projects` ADD `management_style` text;
--> statement-breakpoint
-- Give the demo portfolio one example of each management style. Reads default a null
-- style to waterfall, so rows that predate this migration stay usable either way.
UPDATE `projects` SET `management_style` = 'agile' WHERE `management_style` IS NULL AND `code` = 'HEL';
--> statement-breakpoint
UPDATE `projects` SET `management_style` = 'hybrid' WHERE `management_style` IS NULL AND `code` = 'NIM';
--> statement-breakpoint
UPDATE `projects` SET `management_style` = 'kanban' WHERE `management_style` IS NULL AND `code` = 'BEA';
--> statement-breakpoint
UPDATE `projects` SET `management_style` = 'prince2' WHERE `management_style` IS NULL AND `code` = 'SEN';
--> statement-breakpoint
UPDATE `projects` SET `management_style` = 'waterfall' WHERE `management_style` IS NULL;
