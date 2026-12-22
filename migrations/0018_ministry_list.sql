-- The Ministry of Education's own list (bilim.gov.tm/reyting), for the
-- "Check a university" page. Rows are loaded from the copied page, not from
-- the repo. ministry_search is its full-text index (rowid = entry id).
-- 0017 (Telegram bot) is applied in production from its own branch.
CREATE TABLE `ministry_lists` (
	`id` integer PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`title_en` text NOT NULL,
	`title_tk` text NOT NULL,
	`title_ru` text NOT NULL,
	`source_url` text NOT NULL,
	`last_checked` text NOT NULL,
	`rows_read` integer NOT NULL,
	`complete` integer DEFAULT false NOT NULL,
	`note_en` text,
	`note_tk` text,
	`note_ru` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ministry_lists_code_unique` ON `ministry_lists` (`code`);--> statement-breakpoint
CREATE TABLE `ministry_list_entries` (
	`id` integer PRIMARY KEY NOT NULL,
	`list_id` integer NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`country_code` text NOT NULL,
	`country_en` text NOT NULL,
	`country_tk` text NOT NULL,
	`country_ru` text NOT NULL,
	`passes` integer NOT NULL,
	`university_id` integer,
	FOREIGN KEY (`list_id`) REFERENCES `ministry_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`university_id`) REFERENCES `universities`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ministry_list_entries_position_unique` ON `ministry_list_entries` (`list_id`,`position`);--> statement-breakpoint
CREATE INDEX `ministry_list_entries_country_idx` ON `ministry_list_entries` (`list_id`,`country_code`,`name`);--> statement-breakpoint
CREATE INDEX `ministry_list_entries_university_idx` ON `ministry_list_entries` (`university_id`);--> statement-breakpoint
CREATE VIRTUAL TABLE `ministry_search` USING fts5(
  `body`,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
