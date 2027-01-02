CREATE TABLE `used_sign_ins` (
	`key` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `used_sign_ins_expires_idx` ON `used_sign_ins` (`expires_at`);