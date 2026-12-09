CREATE TABLE `city_costs` (
	`country_code` text NOT NULL,
	`city` text NOT NULL,
	`living_cost_month_min` integer NOT NULL,
	`living_cost_month_max` integer,
	`currency` text NOT NULL,
	`last_checked` text NOT NULL,
	`source_url` text NOT NULL,
	PRIMARY KEY(`country_code`, `city`),
	FOREIGN KEY (`country_code`) REFERENCES `countries`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "city_costs_amounts" CHECK("city_costs"."living_cost_month_min" >= 0 and ("city_costs"."living_cost_month_max" is null or "city_costs"."living_cost_month_max" >= "city_costs"."living_cost_month_min")),
	CONSTRAINT "city_costs_currency" CHECK(length("city_costs"."currency") = 3)
);
--> statement-breakpoint
ALTER TABLE `universities` ADD `living_cost_month_min` integer;--> statement-breakpoint
ALTER TABLE `universities` ADD `living_cost_month_max` integer;--> statement-breakpoint
ALTER TABLE `universities` ADD `living_cost_currency` text;--> statement-breakpoint
ALTER TABLE `universities` ADD `living_cost_last_checked` text;--> statement-breakpoint
ALTER TABLE `universities` ADD `living_cost_source_url` text;