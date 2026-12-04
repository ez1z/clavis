CREATE TABLE `currency_rates` (
	`code` text PRIMARY KEY NOT NULL,
	`per_usd` real NOT NULL,
	`rate_date` text NOT NULL,
	CONSTRAINT "currency_rates_code" CHECK(length("currency_rates"."code") = 3 and "currency_rates"."code" = upper("currency_rates"."code") and "currency_rates"."code" <> 'USD'),
	CONSTRAINT "currency_rates_per_usd" CHECK("currency_rates"."per_usd" > 0)
);
--> statement-breakpoint
ALTER TABLE `programs` ADD `tuition_amount` integer;--> statement-breakpoint
ALTER TABLE `programs` ADD `tuition_currency` text;