CREATE TABLE `test_centres` (
	`id` integer PRIMARY KEY NOT NULL,
	`test` text NOT NULL,
	`mode` text NOT NULL,
	`name` text NOT NULL,
	`place` text,
	`place_tk` text,
	`place_ru` text,
	`country_code` text,
	`fee_amount` integer,
	`fee_currency` text,
	`fee_from` integer DEFAULT false NOT NULL,
	`results_days_min` integer,
	`results_days_max` integer,
	`note_en` text,
	`note_tk` text,
	`note_ru` text,
	`last_checked` text NOT NULL,
	`source_url` text,
	`published` integer DEFAULT false NOT NULL,
	CONSTRAINT "test_centres_test" CHECK("test_centres"."test" in ('ielts', 'toefl', 'duolingo', 'sat', 'pte', 'yos', 'muet', 'trki')),
	CONSTRAINT "test_centres_mode" CHECK("test_centres"."mode" in ('in_person', 'online')),
	CONSTRAINT "test_centres_fee" CHECK(("test_centres"."fee_amount" is null and "test_centres"."fee_currency" is null) or ("test_centres"."fee_amount" >= 0 and length("test_centres"."fee_currency") = 3)),
	CONSTRAINT "test_centres_results" CHECK("test_centres"."results_days_min" is null or ("test_centres"."results_days_min" >= 0 and ("test_centres"."results_days_max" is null or "test_centres"."results_days_max" >= "test_centres"."results_days_min"))),
	CONSTRAINT "test_centres_place" CHECK("test_centres"."mode" = 'online' or "test_centres"."place" is not null),
	CONSTRAINT "test_centres_published_source" CHECK("test_centres"."published" = 0 or "test_centres"."source_url" is not null)
);
--> statement-breakpoint
CREATE INDEX `test_centres_test_idx` ON `test_centres` (`test`,`published`);--> statement-breakpoint
CREATE TABLE `test_dates` (
	`id` integer PRIMARY KEY NOT NULL,
	`centre_id` integer NOT NULL,
	`test_date` text NOT NULL,
	`registration_closes` text,
	`results_date` text,
	FOREIGN KEY (`centre_id`) REFERENCES `test_centres`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "test_dates_order" CHECK(("test_dates"."registration_closes" is null or "test_dates"."registration_closes" <= "test_dates"."test_date") and ("test_dates"."results_date" is null or "test_dates"."results_date" >= "test_dates"."test_date"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `test_dates_centre_date_unique` ON `test_dates` (`centre_id`,`test_date`);--> statement-breakpoint
CREATE INDEX `test_dates_closes_idx` ON `test_dates` (`registration_closes`);--> statement-breakpoint
CREATE TABLE `test_reminder_log` (
	`user_id` text NOT NULL,
	`test_date_id` integer NOT NULL,
	`days_before` integer NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `test_date_id`, `days_before`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`test_date_id`) REFERENCES `test_dates`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "test_reminder_log_days_before" CHECK("test_reminder_log"."days_before" in (7, 1))
);
