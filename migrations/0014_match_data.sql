CREATE TABLE `city_facts` (
	`country_code` text NOT NULL,
	`city` text NOT NULL,
	`size` text,
	`size_source_url` text,
	`size_last_checked` text,
	`climate` text,
	`climate_source_url` text,
	`climate_last_checked` text,
	`safety` text,
	`safety_source_url` text,
	`safety_last_checked` text,
	`student_life` text,
	`student_life_source_url` text,
	`student_life_last_checked` text,
	`turkmen_students` text,
	`turkmen_students_source_url` text,
	`turkmen_students_last_checked` text,
	PRIMARY KEY(`country_code`, `city`),
	FOREIGN KEY (`country_code`) REFERENCES `countries`(`code`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "city_facts_size" CHECK(("city_facts"."size" is null and "city_facts"."size_source_url" is null and "city_facts"."size_last_checked" is null) or ("city_facts"."size" in ('big', 'city', 'small_town') and "city_facts"."size_source_url" is not null and "city_facts"."size_last_checked" is not null)),
	CONSTRAINT "city_facts_climate" CHECK(("city_facts"."climate" is null and "city_facts"."climate_source_url" is null and "city_facts"."climate_last_checked" is null) or ("city_facts"."climate" in ('cold_winters', 'mild', 'hot') and "city_facts"."climate_source_url" is not null and "city_facts"."climate_last_checked" is not null)),
	CONSTRAINT "city_facts_safety" CHECK(("city_facts"."safety" is null and "city_facts"."safety_source_url" is null and "city_facts"."safety_last_checked" is null) or ("city_facts"."safety" in ('lower_concern', 'medium', 'higher_concern') and "city_facts"."safety_source_url" is not null and "city_facts"."safety_last_checked" is not null)),
	CONSTRAINT "city_facts_student_life" CHECK(("city_facts"."student_life" is null and "city_facts"."student_life_source_url" is null and "city_facts"."student_life_last_checked" is null) or ("city_facts"."student_life" in ('lively', 'some', 'quiet') and "city_facts"."student_life_source_url" is not null and "city_facts"."student_life_last_checked" is not null)),
	CONSTRAINT "city_facts_turkmen_students" CHECK(("city_facts"."turkmen_students" is null and "city_facts"."turkmen_students_source_url" is null and "city_facts"."turkmen_students_last_checked" is null) or ("city_facts"."turkmen_students" in ('many', 'some', 'few') and "city_facts"."turkmen_students_source_url" is not null and "city_facts"."turkmen_students_last_checked" is not null))
);
--> statement-breakpoint
ALTER TABLE `programs` ADD `competitiveness` text;--> statement-breakpoint
ALTER TABLE `programs` ADD `competitiveness_basis` text;--> statement-breakpoint
ALTER TABLE `programs` ADD `competitiveness_source_url` text;--> statement-breakpoint
ALTER TABLE `programs` ADD `competitiveness_last_checked` text;--> statement-breakpoint
ALTER TABLE `universities` ADD `competitiveness` text;--> statement-breakpoint
ALTER TABLE `universities` ADD `competitiveness_basis` text;--> statement-breakpoint
ALTER TABLE `universities` ADD `competitiveness_source_url` text;--> statement-breakpoint
ALTER TABLE `universities` ADD `competitiveness_last_checked` text;--> statement-breakpoint
UPDATE `programs` SET `requirements` = json_set(json_remove(`requirements`, '$.otherTests'), '$.toeflMin', coalesce(json_extract(`requirements`, '$.toeflMin'), (select cast(json_extract(value, '$.min') as integer) from json_each(`requirements`, '$.otherTests') where lower(trim(json_extract(value, '$.name'))) in ('toefl', 'toefl ibt') and json_extract(value, '$.min') is not null limit 1)), '$.duolingoMin', coalesce(json_extract(`requirements`, '$.duolingoMin'), (select cast(json_extract(value, '$.min') as integer) from json_each(`requirements`, '$.otherTests') where lower(trim(json_extract(value, '$.name'))) in ('duolingo', 'duolingo english test', 'det') and json_extract(value, '$.min') is not null limit 1)), '$.satMin', coalesce(json_extract(`requirements`, '$.satMin'), (select cast(json_extract(value, '$.min') as integer) from json_each(`requirements`, '$.otherTests') where lower(trim(json_extract(value, '$.name'))) in ('sat') and json_extract(value, '$.min') is not null limit 1)), '$.gradeMin5', json_extract(`requirements`, '$.gradeMin5'), '$.otherTests', json((select coalesce(json_group_array(json(value)), '[]') from json_each(`requirements`, '$.otherTests') where lower(trim(json_extract(value, '$.name'))) not in ('toefl', 'toefl ibt', 'duolingo', 'duolingo english test', 'det', 'sat'))));
