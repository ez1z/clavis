CREATE TABLE `ai_answers` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`lang` text NOT NULL,
	`personal` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_answers_created_idx` ON `ai_answers` (`created_at`);--> statement-breakpoint
CREATE TABLE `ai_usage` (
	`day` text NOT NULL,
	`subject` text NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `subject`)
);
