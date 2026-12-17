CREATE TABLE `reminder_snoozes` (
	`tracker_item_id` integer PRIMARY KEY NOT NULL,
	`remind_on` text NOT NULL,
	FOREIGN KEY (`tracker_item_id`) REFERENCES `tracker_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reminder_snoozes_remind_on_idx` ON `reminder_snoozes` (`remind_on`);--> statement-breakpoint
ALTER TABLE `profiles` ADD `notify_replies` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `profiles` ADD `notify_changes` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `account_provider_account_idx` ON `account` (`provider_id`,`account_id`);