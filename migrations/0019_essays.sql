CREATE TABLE `essays` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`tracker_item_id` integer,
	`title` text NOT NULL,
	`prompt` text,
	`body` text DEFAULT '' NOT NULL,
	`word_limit` integer,
	`review` text,
	`review_lang` text,
	`review_key` text,
	`reviewed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracker_item_id`) REFERENCES `tracker_items`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `essays_user_idx` ON `essays` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `essays_item_idx` ON `essays` (`tracker_item_id`);