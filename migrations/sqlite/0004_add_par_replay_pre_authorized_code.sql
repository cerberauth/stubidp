CREATE TABLE `pre_authorized_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`grant_id` text,
	`expires_at` integer,
	`payload` text
);
--> statement-breakpoint
CREATE INDEX `pre_authorized_codes_grant_id_idx` ON `pre_authorized_codes` (`grant_id`);--> statement-breakpoint
CREATE INDEX `pre_authorized_codes_expires_at_idx` ON `pre_authorized_codes` (`expires_at`);--> statement-breakpoint
CREATE TABLE `pushed_authorization_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer,
	`payload` text
);
--> statement-breakpoint
CREATE INDEX `pushed_authorization_requests_expires_at_idx` ON `pushed_authorization_requests` (`expires_at`);--> statement-breakpoint
CREATE TABLE `replay_detections` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer,
	`payload` text
);
--> statement-breakpoint
CREATE INDEX `replay_detections_expires_at_idx` ON `replay_detections` (`expires_at`);