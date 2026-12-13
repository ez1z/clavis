CREATE TABLE `document_steps` (
	`country_code` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`detail` text NOT NULL,
	`place` text,
	`time` text,
	`last_checked` text NOT NULL,
	`source_url` text NOT NULL,
	PRIMARY KEY(`country_code`, `position`),
	FOREIGN KEY (`country_code`) REFERENCES `countries`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "document_steps_position" CHECK("document_steps"."position" >= 1)
);
