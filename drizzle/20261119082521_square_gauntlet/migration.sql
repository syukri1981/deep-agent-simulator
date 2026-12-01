ALTER TABLE `agents` ADD `gender` text DEFAULT 'neutral' NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `avatar` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE agents SET avatar = CASE ((id - 1) % 8) WHEN 0 THEN 'reed' WHEN 1 THEN 'aspen' WHEN 2 THEN 'sorrel' WHEN 3 THEN 'birch' WHEN 4 THEN 'cedar' WHEN 5 THEN 'maple' WHEN 6 THEN 'sage' WHEN 7 THEN 'willow' END,
gender = CASE ((id - 1) % 8) WHEN 0 THEN 'neutral' WHEN 1 THEN 'masculine' WHEN 2 THEN 'feminine' WHEN 3 THEN 'neutral' WHEN 4 THEN 'masculine' WHEN 5 THEN 'feminine' WHEN 6 THEN 'neutral' WHEN 7 THEN 'feminine' END;
