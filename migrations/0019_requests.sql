CREATE TABLE `request_votes` (
	`user_id` text NOT NULL,
	`request_id` integer NOT NULL,
	PRIMARY KEY(`user_id`, `request_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`request_id`) REFERENCES `requests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `request_votes_request_idx` ON `request_votes` (`request_id`);--> statement-breakpoint
CREATE TABLE `requests` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`visibility` text DEFAULT 'private' NOT NULL,
	`entity_type` text,
	`entity_id` integer,
	`field` text,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`proposed_value` text,
	`source_url` text,
	`page_path` text,
	`lang` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`admin_note` text,
	`vote_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "requests_kind" CHECK("requests"."kind" in ('data', 'missing', 'broken', 'translation', 'feature', 'other')),
	CONSTRAINT "requests_visibility" CHECK("requests"."visibility" in ('private', 'public')),
	CONSTRAINT "requests_status" CHECK("requests"."status" in ('new', 'in_progress', 'done', 'declined')),
	CONSTRAINT "requests_entity_type" CHECK("requests"."entity_type" is null or "requests"."entity_type" in ('university', 'college', 'program', 'scholarship')),
	CONSTRAINT "requests_field" CHECK("requests"."field" is null or "requests"."field" in ('tuition', 'deadline', 'requirements', 'ministry', 'scholarship', 'other')),
	CONSTRAINT "requests_entity_pair" CHECK(("requests"."entity_type" is null) = ("requests"."entity_id" is null))
);
--> statement-breakpoint
CREATE INDEX `requests_user_created_idx` ON `requests` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `requests_board_votes_idx` ON `requests` (`visibility`,`hidden`,`vote_count`,`created_at`);--> statement-breakpoint
CREATE INDEX `requests_board_new_idx` ON `requests` (`visibility`,`hidden`,`created_at`);--> statement-breakpoint
CREATE INDEX `requests_status_idx` ON `requests` (`status`,`created_at`);--> statement-breakpoint
-- Old "Report a mistake" messages move in as private "wrong or old info"
-- requests with no sender (the old form stored none). mistake_reports itself is
-- left as it was. The language of an old message isn't known; tk is the default.
INSERT INTO `requests` (`kind`, `visibility`, `entity_type`, `entity_id`, `field`, `title`, `body`, `lang`, `status`, `created_at`, `updated_at`)
SELECT
	'data',
	'private',
	CASE WHEN `entity_type` IN ('university', 'college', 'program', 'scholarship') AND `entity_id` GLOB '[0-9]*' AND `entity_id` NOT GLOB '*[^0-9]*' THEN `entity_type` END,
	CASE WHEN `entity_type` IN ('university', 'college', 'program', 'scholarship') AND `entity_id` GLOB '[0-9]*' AND `entity_id` NOT GLOB '*[^0-9]*' THEN CAST(`entity_id` AS integer) END,
	'other',
	substr(replace(replace(trim(`message`), char(13), ' '), char(10), ' '), 1, 120),
	`message`,
	'tk',
	CASE `status` WHEN 'resolved' THEN 'done' WHEN 'dismissed' THEN 'declined' ELSE 'new' END,
	`created_at`,
	`created_at`
FROM `mistake_reports`
ORDER BY `id`;
