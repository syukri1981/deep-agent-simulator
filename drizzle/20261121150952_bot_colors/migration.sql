ALTER TABLE `agents` ADD `shirt_color` text DEFAULT '#3b82f6' NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `hair_color` text DEFAULT '#352922' NOT NULL;
--> statement-breakpoint
UPDATE agents
SET
  shirt_color = CASE lower(name)
    WHEN 'prime' THEN '#1f3b33'
    WHEN 'atlas' THEN '#24476e'
    WHEN 'ledger' THEN '#31493c'
    WHEN 'orbit' THEN '#40376e'
    WHEN 'juno' THEN '#256d6b'
    WHEN 'sable' THEN '#7c3f58'
    WHEN 'quill' THEN '#475569'
    WHEN 'tempo' THEN '#2f6f8f'
    WHEN 'pixel' THEN '#3b82f6'
    WHEN 'kernel' THEN '#6366f1'
    WHEN 'vector' THEN '#0ea5e9'
    WHEN 'probe' THEN '#10b981'
    WHEN 'sketch' THEN '#a855f7'
    WHEN 'echo' THEN '#14b8a6'
    WHEN 'tally' THEN '#0f766e'
    WHEN 'relay' THEN '#f97316'
    WHEN 'mira' THEN '#e6f4ee'
    WHEN 'bastion' THEN '#26334d'
    ELSE CASE ((id - 1) % 8)
      WHEN 0 THEN '#3b82f6'
      WHEN 1 THEN '#6366f1'
      WHEN 2 THEN '#0ea5e9'
      WHEN 3 THEN '#10b981'
      WHEN 4 THEN '#a855f7'
      WHEN 5 THEN '#14b8a6'
      WHEN 6 THEN '#0f766e'
      WHEN 7 THEN '#f97316'
    END
  END,
  hair_color = CASE lower(name)
    WHEN 'prime' THEN '#2d1b10'
    WHEN 'atlas' THEN '#1e293b'
    WHEN 'ledger' THEN '#724128'
    WHEN 'orbit' THEN '#2e2328'
    WHEN 'juno' THEN '#352922'
    WHEN 'sable' THEN '#834831'
    WHEN 'quill' THEN '#68605d'
    WHEN 'tempo' THEN '#43302a'
    WHEN 'pixel' THEN '#b08b59'
    WHEN 'kernel' THEN '#111827'
    WHEN 'vector' THEN '#403531'
    WHEN 'probe' THEN '#991b1b'
    WHEN 'sketch' THEN '#7c2d12'
    WHEN 'echo' THEN '#d97706'
    WHEN 'tally' THEN '#57534e'
    WHEN 'relay' THEN '#1c1917'
    WHEN 'mira' THEN '#43302a'
    WHEN 'bastion' THEN '#1f2937'
    ELSE CASE ((id - 1) % 8)
      WHEN 0 THEN '#352922'
      WHEN 1 THEN '#724128'
      WHEN 2 THEN '#2e2328'
      WHEN 3 THEN '#b08b59'
      WHEN 4 THEN '#403531'
      WHEN 5 THEN '#834831'
      WHEN 6 THEN '#68605d'
      WHEN 7 THEN '#43302a'
    END
  END;
