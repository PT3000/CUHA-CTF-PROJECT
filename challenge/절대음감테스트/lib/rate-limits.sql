CREATE TABLE `challenge_rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`next_allowed_at` integer NOT NULL,
	`window_ends_at` integer NOT NULL,
	`window_count` integer NOT NULL,
	`day_ends_at` integer NOT NULL,
	`day_count` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `challenge_rate_limits_expiry` ON `challenge_rate_limits` (`day_ends_at`);