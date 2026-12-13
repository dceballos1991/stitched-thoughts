CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "account_created_at_minute" CHECK ("account"."created_at" = date_trunc('minute', "account"."created_at")),
	CONSTRAINT "account_updated_at_minute" CHECK ("account"."updated_at" = date_trunc('minute', "account"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean DEFAULT false NOT NULL,
	"transports" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()),
	"last_used_at" timestamp with time zone,
	"aaguid" text,
	CONSTRAINT "passkey_created_at_minute" CHECK ("passkey"."created_at" = date_trunc('minute', "passkey"."created_at")),
	CONSTRAINT "passkey_last_used_at_minute" CHECK ("passkey"."last_used_at" = date_trunc('minute', "passkey"."last_used_at"))
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "session_created_at_minute" CHECK ("session"."created_at" = date_trunc('minute', "session"."created_at")),
	CONSTRAINT "session_updated_at_minute" CHECK ("session"."updated_at" = date_trunc('minute', "session"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "user_created_at_minute" CHECK ("user"."created_at" = date_trunc('minute', "user"."created_at")),
	CONSTRAINT "user_updated_at_minute" CHECK ("user"."updated_at" = date_trunc('minute', "user"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "verification_created_at_minute" CHECK ("verification"."created_at" = date_trunc('minute', "verification"."created_at")),
	CONSTRAINT "verification_updated_at_minute" CHECK ("verification"."updated_at" = date_trunc('minute', "verification"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "hand_marks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"version" integer NOT NULL,
	"width" double precision NOT NULL,
	"height" double precision NOT NULL,
	"strokes" jsonb,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "hand_marks_version_positive" CHECK ("hand_marks"."version" >= 1),
	CONSTRAINT "hand_marks_width_positive" CHECK ("hand_marks"."width" > 0),
	CONSTRAINT "hand_marks_height_positive" CHECK ("hand_marks"."height" > 0),
	CONSTRAINT "hand_marks_strokes_shape" CHECK ("hand_marks"."strokes" IS NULL OR (jsonb_typeof("hand_marks"."strokes") = 'array' AND pg_column_size("hand_marks"."strokes") <= 12288)),
	CONSTRAINT "hand_marks_deleted_at_minute" CHECK ("hand_marks"."deleted_at" = date_trunc('minute', "hand_marks"."deleted_at")),
	CONSTRAINT "hand_marks_created_at_minute" CHECK ("hand_marks"."created_at" = date_trunc('minute', "hand_marks"."created_at")),
	CONSTRAINT "hand_marks_updated_at_minute" CHECK ("hand_marks"."updated_at" = date_trunc('minute', "hand_marks"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "writer_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"pen_name" text,
	"pen_name_skeleton" text NOT NULL,
	"read_languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_signature" text,
	"current_hand_mark_id" uuid,
	"profile_note" text,
	"timezone" text,
	"status" text DEFAULT 'active' NOT NULL,
	"role" text DEFAULT 'writer' NOT NULL,
	"terms_version" text,
	"age_attested_at" timestamp with time zone,
	"legal_hold_at" timestamp with time zone,
	"threads_stitched" integer DEFAULT 0 NOT NULL,
	"kept_count" integer DEFAULT 0 NOT NULL,
	"tz_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "writer_profiles_pen_name_skeleton_unique" UNIQUE("pen_name_skeleton"),
	CONSTRAINT "writer_profiles_pen_name_present" CHECK ("writer_profiles"."pen_name" IS NOT NULL OR "writer_profiles"."status" = 'deleted'),
	CONSTRAINT "writer_profiles_age_attested" CHECK ("writer_profiles"."age_attested_at" IS NOT NULL OR "writer_profiles"."status" = 'deleted'),
	CONSTRAINT "writer_profiles_status_shape" CHECK ("writer_profiles"."status" IN ('active', 'banned', 'deleted')),
	CONSTRAINT "writer_profiles_role_shape" CHECK ("writer_profiles"."role" IN ('writer', 'steward', 'owner')),
	CONSTRAINT "writer_profiles_last_signature_shape" CHECK ("writer_profiles"."last_signature" IS NULL OR "writer_profiles"."last_signature" IN ('named', 'anonymous')),
	CONSTRAINT "writer_profiles_profile_note_length" CHECK ("writer_profiles"."profile_note" IS NULL OR char_length("writer_profiles"."profile_note") <= 280),
	CONSTRAINT "writer_profiles_profile_note_line_breaks" CHECK ("writer_profiles"."profile_note" IS NULL OR length("writer_profiles"."profile_note") - length(replace("writer_profiles"."profile_note", chr(10), '')) <= 3),
	CONSTRAINT "writer_profiles_threads_stitched_nonnegative" CHECK ("writer_profiles"."threads_stitched" >= 0),
	CONSTRAINT "writer_profiles_kept_count_nonnegative" CHECK ("writer_profiles"."kept_count" >= 0),
	CONSTRAINT "writer_profiles_age_attested_at_minute" CHECK ("writer_profiles"."age_attested_at" = date_trunc('minute', "writer_profiles"."age_attested_at")),
	CONSTRAINT "writer_profiles_legal_hold_at_minute" CHECK ("writer_profiles"."legal_hold_at" = date_trunc('minute', "writer_profiles"."legal_hold_at")),
	CONSTRAINT "writer_profiles_tz_changed_at_minute" CHECK ("writer_profiles"."tz_changed_at" = date_trunc('minute', "writer_profiles"."tz_changed_at")),
	CONSTRAINT "writer_profiles_created_at_minute" CHECK ("writer_profiles"."created_at" = date_trunc('minute', "writer_profiles"."created_at")),
	CONSTRAINT "writer_profiles_updated_at_minute" CHECK ("writer_profiles"."updated_at" = date_trunc('minute', "writer_profiles"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form" text NOT NULL,
	"title" text,
	"lang" text NOT NULL,
	"seed_word" text,
	"opener_hand_id" uuid NOT NULL,
	"stitch_count" integer DEFAULT 0 NOT NULL,
	"word_count" integer DEFAULT 0 NOT NULL,
	"char_count" integer DEFAULT 0 NOT NULL,
	"keep_count" integer DEFAULT 0 NOT NULL,
	"bucket" text DEFAULT 'just-opened' NOT NULL,
	"rank_score" double precision DEFAULT 0 NOT NULL,
	"rank_band" integer DEFAULT 0 NOT NULL,
	"rank_dirty" boolean DEFAULT true NOT NULL,
	"last_stitch_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"knotted_at" timestamp with time zone,
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "threads_form_shape" CHECK ("threads"."form" IN ('story', 'poem', 'lyric', 'fragment')),
	CONSTRAINT "threads_title_length" CHECK (length("threads"."title") <= 120),
	CONSTRAINT "threads_title_controls" CHECK ("threads"."title" !~ '[\x00-\x08\x0B\x0C\x0D-\x1F\x7F-\x9F]' AND translate("threads"."title", chr(1564)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8294)||chr(8295)||chr(8296)||chr(8297), '') = "threads"."title"),
	CONSTRAINT "threads_lang_shape" CHECK ("threads"."lang" ~ '^[a-z]{2,3}(-[A-Za-z0-9]+)*$|^und$'),
	CONSTRAINT "threads_stitch_count_range" CHECK ("threads"."stitch_count" BETWEEN 0 AND 24),
	CONSTRAINT "threads_word_count_range" CHECK ("threads"."word_count" BETWEEN 0 AND 1500),
	CONSTRAINT "threads_char_count_range" CHECK ("threads"."char_count" BETWEEN 0 AND 4500),
	CONSTRAINT "threads_keep_count_nonnegative" CHECK ("threads"."keep_count" >= 0),
	CONSTRAINT "threads_bucket_shape" CHECK ("threads"."bucket" IN ('just-opened', 'moving', 'nearly-knotted')),
	CONSTRAINT "threads_rank_band_nonnegative" CHECK ("threads"."rank_band" >= 0),
	CONSTRAINT "threads_last_stitch_at_minute" CHECK ("threads"."last_stitch_at" = date_trunc('minute', "threads"."last_stitch_at")),
	CONSTRAINT "threads_knotted_at_minute" CHECK ("threads"."knotted_at" = date_trunc('minute', "threads"."knotted_at")),
	CONSTRAINT "threads_hidden_at_minute" CHECK ("threads"."hidden_at" = date_trunc('minute', "threads"."hidden_at")),
	CONSTRAINT "threads_created_at_minute" CHECK ("threads"."created_at" = date_trunc('minute', "threads"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "stitches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"hand_id" uuid NOT NULL,
	"parent_stitch_id" uuid,
	"seq" integer NOT NULL,
	"signature" text NOT NULL,
	"display_pen_name" text,
	"hand_mark_id" uuid,
	"text" text NOT NULL,
	"word_count" integer NOT NULL,
	"grapheme_count" integer NOT NULL,
	"count_unit" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"hidden_at" timestamp with time zone,
	"quarantined_at" timestamp with time zone,
	CONSTRAINT "stitches_thread_id_id_unique" UNIQUE("thread_id","id"),
	CONSTRAINT "stitches_parent_not_self" CHECK ("stitches"."parent_stitch_id" IS NULL OR "stitches"."parent_stitch_id" <> "stitches"."id"),
	CONSTRAINT "stitches_seq_range" CHECK ("stitches"."seq" BETWEEN 1 AND 24),
	CONSTRAINT "stitches_signature_shape" CHECK ("stitches"."signature" IN ('named', 'anonymous')),
	CONSTRAINT "stitches_count_unit_shape" CHECK ("stitches"."count_unit" IN ('word', 'char')),
	CONSTRAINT "stitches_unit_bounds" CHECK (("stitches"."count_unit" = 'word' AND "stitches"."word_count" BETWEEN 1 AND 50 AND "stitches"."grapheme_count" BETWEEN 1 AND 400) OR ("stitches"."count_unit" = 'char' AND "stitches"."word_count" = 0 AND "stitches"."grapheme_count" BETWEEN 1 AND 120)),
	CONSTRAINT "stitches_anonymity_shape" CHECK (("stitches"."signature" = 'named' AND "stitches"."display_pen_name" IS NOT NULL) OR ("stitches"."signature" = 'anonymous' AND "stitches"."display_pen_name" IS NULL AND "stitches"."hand_mark_id" IS NULL)),
	CONSTRAINT "stitches_text_controls" CHECK ("stitches"."text" !~ '[\x00-\x08\x0B\x0C\x0D-\x1F\x7F-\x9F]' AND translate("stitches"."text", chr(1564)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8294)||chr(8295)||chr(8296)||chr(8297), '') = "stitches"."text"),
	CONSTRAINT "stitches_created_at_minute" CHECK ("stitches"."created_at" = date_trunc('minute', "stitches"."created_at")),
	CONSTRAINT "stitches_hidden_at_minute" CHECK ("stitches"."hidden_at" = date_trunc('minute', "stitches"."hidden_at")),
	CONSTRAINT "stitches_quarantined_at_minute" CHECK ("stitches"."quarantined_at" IS NULL OR "stitches"."quarantined_at" = date_trunc('minute', "stitches"."quarantined_at"))
);
--> statement-breakpoint
CREATE TABLE "strand_knots" (
	"thread_id" uuid NOT NULL,
	"end_stitch_id" uuid NOT NULL,
	"knotted_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "strand_knots_thread_id_end_stitch_id_pk" PRIMARY KEY("thread_id","end_stitch_id"),
	CONSTRAINT "strand_knots_knotted_at_minute" CHECK ("strand_knots"."knotted_at" = date_trunc('minute', "strand_knots"."knotted_at"))
);
--> statement-breakpoint
CREATE TABLE "follows" (
	"follower_id" text NOT NULL,
	"following_id" text NOT NULL,
	CONSTRAINT "follows_follower_id_following_id_pk" PRIMARY KEY("follower_id","following_id"),
	CONSTRAINT "follows_not_self" CHECK ("follows"."follower_id" <> "follows"."following_id")
);
--> statement-breakpoint
CREATE TABLE "keeps" (
	"user_id" text NOT NULL,
	"thread_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "keeps_user_id_thread_id_pk" PRIMARY KEY("user_id","thread_id"),
	CONSTRAINT "keeps_created_at_minute" CHECK ("keeps"."created_at" = date_trunc('minute', "keeps"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "thread_blocks" (
	"blocker_id" text NOT NULL,
	"thread_id" uuid NOT NULL,
	"hand_id" uuid NOT NULL,
	CONSTRAINT "thread_blocks_blocker_id_thread_id_hand_id_pk" PRIMARY KEY("blocker_id","thread_id","hand_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_id" text NOT NULL,
	"kind" text NOT NULL,
	"actor_pen_name" text,
	"stitch_id" uuid,
	"thread_id" uuid NOT NULL,
	"stitch_lead" text,
	"thread_label" text,
	"color_seq" integer,
	"moderation_category" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "notifications_kind_shape" CHECK ("notifications"."kind" IN ('stitched', 'knotted', 'invited', 'moderation')),
	CONSTRAINT "notifications_created_at_minute" CHECK ("notifications"."created_at" = date_trunc('minute', "notifications"."created_at")),
	CONSTRAINT "notifications_read_at_minute" CHECK ("notifications"."read_at" = date_trunc('minute', "notifications"."read_at")),
	CONSTRAINT "notifications_moderation_category_shape" CHECK ("notifications"."moderation_category" IS NULL OR ("notifications"."kind" = 'moderation' AND "notifications"."moderation_category" IN ('legal-dox','legal-threat','legal-minor','legal-harassment','spam-repeat','not-writing','graphic','second-read-kept')))
);
--> statement-breakpoint
CREATE TABLE "read_markers" (
	"user_id" text NOT NULL,
	"thread_id" uuid NOT NULL,
	"last_stitch_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	CONSTRAINT "read_markers_user_id_thread_id_pk" PRIMARY KEY("user_id","thread_id"),
	CONSTRAINT "read_markers_seq_range" CHECK ("read_markers"."seq" BETWEEN 1 AND 24)
);
--> statement-breakpoint
CREATE TABLE "invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"inviter_id" text NOT NULL,
	"invitee_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"accepted_at" timestamp with time zone,
	CONSTRAINT "invites_created_at_minute" CHECK ("invites"."created_at" = date_trunc('minute', "invites"."created_at")),
	CONSTRAINT "invites_accepted_at_minute" CHECK ("invites"."accepted_at" = date_trunc('minute', "invites"."accepted_at"))
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reporter_id" text,
	"stitch_id" uuid,
	"hand_mark_id" uuid,
	"reason_code" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "reports_exactly_one_target" CHECK (("reports"."stitch_id" IS NOT NULL AND "reports"."hand_mark_id" IS NULL) OR ("reports"."stitch_id" IS NULL AND "reports"."hand_mark_id" IS NOT NULL)),
	CONSTRAINT "reports_reason_code_length" CHECK (length("reports"."reason_code") <= 32),
	CONSTRAINT "reports_note_length" CHECK (length("reports"."note") <= 280),
	CONSTRAINT "reports_status_shape" CHECK ("reports"."status" IN ('open', 'dismissed', 'actioned')),
	CONSTRAINT "reports_created_at_minute" CHECK ("reports"."created_at" = date_trunc('minute', "reports"."created_at")),
	CONSTRAINT "reports_decided_at_minute" CHECK ("reports"."decided_at" = date_trunc('minute', "reports"."decided_at"))
);
--> statement-breakpoint
CREATE TABLE "moderation_actions" (
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "moderation_actions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text,
	"actor_kind" text DEFAULT 'human' NOT NULL,
	"action" text NOT NULL,
	"stitch_id" uuid,
	"thread_id" uuid,
	"hand_mark_id" uuid,
	"reason_internal" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "moderation_actions_actor_kind_shape" CHECK ("moderation_actions"."actor_kind" IN ('human', 'ai')),
	CONSTRAINT "moderation_actions_action_shape" CHECK ("moderation_actions"."action" IN ('hide_stitch', 'hide_thread', 'hide_mark', 'dismiss', 'ban', 'unban', 'unhide_stitch', 'unhide_thread')),
	CONSTRAINT "moderation_actions_target_shape" CHECK (("moderation_actions"."action" IN ('hide_stitch', 'unhide_stitch') AND "moderation_actions"."stitch_id" IS NOT NULL AND "moderation_actions"."thread_id" IS NULL AND "moderation_actions"."hand_mark_id" IS NULL) OR ("moderation_actions"."action" IN ('hide_thread', 'unhide_thread') AND "moderation_actions"."thread_id" IS NOT NULL AND "moderation_actions"."stitch_id" IS NULL AND "moderation_actions"."hand_mark_id" IS NULL) OR ("moderation_actions"."action" = 'hide_mark' AND "moderation_actions"."hand_mark_id" IS NOT NULL AND "moderation_actions"."stitch_id" IS NULL AND "moderation_actions"."thread_id" IS NULL) OR ("moderation_actions"."action" IN ('ban', 'unban', 'dismiss') AND "moderation_actions"."stitch_id" IS NULL AND "moderation_actions"."thread_id" IS NULL AND "moderation_actions"."hand_mark_id" IS NULL)),
	CONSTRAINT "moderation_actions_reason_length" CHECK (length("moderation_actions"."reason_internal") <= 500),
	CONSTRAINT "moderation_actions_created_at_minute" CHECK ("moderation_actions"."created_at" = date_trunc('minute', "moderation_actions"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "moderation_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stitch_id" uuid,
	"disposition" text NOT NULL,
	"verdict" text,
	"reason" text,
	"confidence" numeric(4, 3),
	"screens" jsonb NOT NULL,
	"form" text NOT NULL,
	"unit" text NOT NULL,
	"units" integer NOT NULL,
	"model" text NOT NULL,
	"provider_model" text,
	"prompt_version" text NOT NULL,
	"mode" text NOT NULL,
	"over_cap" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "moderation_attempts_disposition_shape" CHECK ("moderation_attempts"."disposition" IN ('pass','hold','reject','quarantine','unavailable','over-cap','cached-pass','cached-reject')),
	CONSTRAINT "moderation_attempts_verdict_shape" CHECK ("moderation_attempts"."verdict" IS NULL OR "moderation_attempts"."verdict" IN ('pass','hold','reject','refusal','unavailable')),
	CONSTRAINT "moderation_attempts_reason_shape" CHECK ("moderation_attempts"."reason" IS NULL OR "moderation_attempts"."reason" IN ('sincere','genuine-writing','experimental-form','other-language','keyboard-mash','spam','derail','hate-as-point','near-duplicate','prompt-injection','troll-disguised-as-effort','graphic-sexual','legal-floor','borderline','refusal')),
	CONSTRAINT "moderation_attempts_confidence_range" CHECK ("moderation_attempts"."confidence" IS NULL OR ("moderation_attempts"."confidence" >= 0 AND "moderation_attempts"."confidence" <= 1)),
	CONSTRAINT "moderation_attempts_mode_shape" CHECK ("moderation_attempts"."mode" IN ('observe','enforce')),
	CONSTRAINT "moderation_attempts_created_at_minute" CHECK ("moderation_attempts"."created_at" = date_trunc('minute', "moderation_attempts"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "moderation_review_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stitch_id" uuid,
	"source" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_name" text,
	"run_after" timestamp with time zone,
	"verdict_id" uuid,
	"review_text_id" uuid,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "moderation_review_jobs_source_shape" CHECK ("moderation_review_jobs"."source" IN ('hold','fail-open','sample','report','second-read')),
	CONSTRAINT "moderation_review_jobs_stitch_shape" CHECK (("moderation_review_jobs"."source" = 'second-read' AND "moderation_review_jobs"."stitch_id" IS NULL) OR ("moderation_review_jobs"."source" <> 'second-read' AND "moderation_review_jobs"."stitch_id" IS NOT NULL)),
	CONSTRAINT "moderation_review_jobs_text_shape" CHECK (("moderation_review_jobs"."source" = 'second-read' AND "moderation_review_jobs"."review_text_id" IS NOT NULL) OR ("moderation_review_jobs"."source" <> 'second-read' AND "moderation_review_jobs"."review_text_id" IS NULL)),
	CONSTRAINT "moderation_review_jobs_status_shape" CHECK ("moderation_review_jobs"."status" IN ('pending','processing','done','failed','dead')),
	CONSTRAINT "moderation_review_jobs_run_after_minute" CHECK ("moderation_review_jobs"."run_after" IS NULL OR "moderation_review_jobs"."run_after" = date_trunc('minute', "moderation_review_jobs"."run_after")),
	CONSTRAINT "moderation_review_jobs_created_at_minute" CHECK ("moderation_review_jobs"."created_at" = date_trunc('minute', "moderation_review_jobs"."created_at")),
	CONSTRAINT "moderation_review_jobs_updated_at_minute" CHECK ("moderation_review_jobs"."updated_at" = date_trunc('minute', "moderation_review_jobs"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "moderation_review_texts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"writer_id" text NOT NULL,
	"text" text NOT NULL,
	"form" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "moderation_review_texts_created_at_minute" CHECK ("moderation_review_texts"."created_at" = date_trunc('minute', "moderation_review_texts"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "moderation_text_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text_hash" text NOT NULL,
	"form" text NOT NULL,
	"scope" text NOT NULL,
	"writer_id" text,
	"outcome" text NOT NULL,
	"reason" text NOT NULL,
	"prompt_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "moderation_text_cache_scope_shape" CHECK ("moderation_text_cache"."scope" IN ('global','writer')),
	CONSTRAINT "moderation_text_cache_writer_shape" CHECK (("moderation_text_cache"."scope" = 'writer' AND "moderation_text_cache"."writer_id" IS NOT NULL) OR ("moderation_text_cache"."scope" = 'global' AND "moderation_text_cache"."writer_id" IS NULL)),
	CONSTRAINT "moderation_text_cache_outcome_shape" CHECK ("moderation_text_cache"."outcome" IN ('pass','reject')),
	CONSTRAINT "moderation_text_cache_reason_shape" CHECK ("moderation_text_cache"."reason" IN ('sincere','genuine-writing','experimental-form','other-language','keyboard-mash','spam','derail','hate-as-point','near-duplicate','prompt-injection','troll-disguised-as-effort','graphic-sexual','legal-floor','borderline','refusal')),
	CONSTRAINT "moderation_text_cache_created_at_minute" CHECK ("moderation_text_cache"."created_at" = date_trunc('minute', "moderation_text_cache"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "moderation_verdicts" (
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "moderation_verdicts_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stitch_id" uuid NOT NULL,
	"tier" integer NOT NULL,
	"verdict" text NOT NULL,
	"reason" text NOT NULL,
	"confidence" numeric(4, 3),
	"model" text NOT NULL,
	"provider_model" text,
	"prompt_version" text NOT NULL,
	"mode" text NOT NULL,
	"usage" jsonb,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "moderation_verdicts_tier_shape" CHECK ("moderation_verdicts"."tier" IN (1, 2)),
	CONSTRAINT "moderation_verdicts_verdict_shape" CHECK ("moderation_verdicts"."verdict" IN ('pass','hold','reject','keep','hide','refusal','unavailable')),
	CONSTRAINT "moderation_verdicts_reason_shape" CHECK ("moderation_verdicts"."reason" IN ('sincere','genuine-writing','experimental-form','other-language','keyboard-mash','spam','derail','hate-as-point','near-duplicate','prompt-injection','troll-disguised-as-effort','graphic-sexual','legal-floor','borderline','refusal')),
	CONSTRAINT "moderation_verdicts_confidence_range" CHECK ("moderation_verdicts"."confidence" IS NULL OR ("moderation_verdicts"."confidence" >= 0 AND "moderation_verdicts"."confidence" <= 1)),
	CONSTRAINT "moderation_verdicts_mode_shape" CHECK ("moderation_verdicts"."mode" IN ('observe','enforce')),
	CONSTRAINT "moderation_verdicts_created_at_minute" CHECK ("moderation_verdicts"."created_at" = date_trunc('minute', "moderation_verdicts"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "daily_spool" (
	"user_id" text NOT NULL,
	"local_date" date NOT NULL,
	"unit" text NOT NULL,
	"units_used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "daily_spool_user_id_local_date_unit_pk" PRIMARY KEY("user_id","local_date","unit"),
	CONSTRAINT "daily_spool_unit_shape" CHECK ("daily_spool"."unit" IN ('word', 'char')),
	CONSTRAINT "daily_spool_units_nonnegative" CHECK ("daily_spool"."units_used" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seeds" (
	"date" date NOT NULL,
	"lang" text NOT NULL,
	"word" text NOT NULL,
	"gloss" text,
	CONSTRAINT "seeds_date_lang_pk" PRIMARY KEY("date","lang")
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"name" text PRIMARY KEY NOT NULL,
	CONSTRAINT "tags_name_controls" CHECK ("tags"."name" !~ '[\x00-\x08\x0B\x0C\x0D-\x1F\x7F-\x9F]' AND translate("tags"."name", chr(1564)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8294)||chr(8295)||chr(8296)||chr(8297), '') = "tags"."name")
);
--> statement-breakpoint
CREATE TABLE "thread_tags" (
	"thread_id" uuid NOT NULL,
	"tag_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "thread_tags_thread_id_tag_id_pk" PRIMARY KEY("thread_id","tag_id"),
	CONSTRAINT "thread_tags_position_range" CHECK ("thread_tags"."position" BETWEEN 0 AND 2)
);
--> statement-breakpoint
CREATE TABLE "public_stats_snapshots" (
	"user_id" text NOT NULL,
	"as_of" date NOT NULL,
	"threads_stitched" integer NOT NULL,
	"kept_count" integer NOT NULL,
	CONSTRAINT "public_stats_snapshots_user_id_as_of_pk" PRIMARY KEY("user_id","as_of"),
	CONSTRAINT "public_stats_snapshots_threads_nonnegative" CHECK ("public_stats_snapshots"."threads_stitched" >= 0),
	CONSTRAINT "public_stats_snapshots_kept_nonnegative" CHECK ("public_stats_snapshots"."kept_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tags_daily_counts" (
	"tag" text NOT NULL,
	"as_of" date NOT NULL,
	"thread_count" integer NOT NULL,
	CONSTRAINT "tags_daily_counts_tag_as_of_pk" PRIMARY KEY("tag","as_of"),
	CONSTRAINT "tags_daily_counts_thread_count_nonnegative" CHECK ("tags_daily_counts"."thread_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job" text NOT NULL,
	"status" text NOT NULL,
	"stats" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" text,
	"actor_label" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limit_windows" (
	"limiter" text NOT NULL,
	"bucket_key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"hits" integer NOT NULL,
	CONSTRAINT "rate_limit_windows_pk" PRIMARY KEY("limiter","bucket_key","window_start"),
	CONSTRAINT "rate_limit_windows_hits_positive" CHECK ("rate_limit_windows"."hits" >= 1),
	CONSTRAINT "rate_limit_windows_limiter_shape" CHECK ("rate_limit_windows"."limiter" ~ '^[a-z0-9-]{1,64}$'),
	CONSTRAINT "rate_limit_windows_bucket_key_shape" CHECK ("rate_limit_windows"."bucket_key" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "rate_limit_windows_window_order" CHECK ("rate_limit_windows"."expires_at" > "rate_limit_windows"."window_start")
);
--> statement-breakpoint
CREATE TABLE "email_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"stream" text NOT NULL,
	"email_hmac" text NOT NULL,
	"source" text NOT NULL,
	"copy_version" text NOT NULL,
	"locale" text NOT NULL,
	"window" text,
	"metadata" jsonb,
	"granted_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_source" text,
	CONSTRAINT "email_consents_stream_shape" CHECK ("email_consents"."stream" IN ('line', 'digest', 'invites', 'bound-month', 'product-notes')),
	CONSTRAINT "email_consents_source_shape" CHECK ("email_consents"."source" IN ('claim', 'signup', 'preference-centre', 'unsubscribe-link', 'one-click')),
	CONSTRAINT "email_consents_window_shape" CHECK ("email_consents"."window" IS NULL OR "email_consents"."window" IN ('morning', 'evening')),
	CONSTRAINT "email_consents_window_line_only" CHECK ("email_consents"."stream" = 'line' OR "email_consents"."window" IS NULL),
	CONSTRAINT "email_consents_granted_at_minute" CHECK ("email_consents"."granted_at" = date_trunc('minute', "email_consents"."granted_at")),
	CONSTRAINT "email_consents_withdrawn_at_minute" CHECK ("email_consents"."withdrawn_at" = date_trunc('minute', "email_consents"."withdrawn_at")),
	CONSTRAINT "email_consents_withdrawn_after_granted" CHECK ("email_consents"."withdrawn_at" IS NULL OR "email_consents"."withdrawn_at" >= "email_consents"."granted_at"),
	CONSTRAINT "email_consents_withdrawn_source_shape" CHECK ("email_consents"."withdrawn_source" IS NULL OR "email_consents"."withdrawn_source" IN ('unsubscribe-link', 'one-click', 'preference-centre')),
	CONSTRAINT "email_consents_withdrawn_source_with_at" CHECK (("email_consents"."withdrawn_at" IS NULL) = ("email_consents"."withdrawn_source" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_key" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"email_hmac" text NOT NULL,
	"status" text NOT NULL,
	"provider_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "email_log_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "email_log_status_shape" CHECK ("email_log"."status" IN ('queued', 'sent', 'failed', 'suppressed')),
	CONSTRAINT "email_log_attempts_nonnegative" CHECK ("email_log"."attempts" >= 0),
	CONSTRAINT "email_log_sent_at_minute" CHECK ("email_log"."sent_at" = date_trunc('minute', "email_log"."sent_at")),
	CONSTRAINT "email_log_created_at_minute" CHECK ("email_log"."created_at" = date_trunc('minute', "email_log"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "email_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"line_cadence" text DEFAULT 'off' NOT NULL,
	"line_window" text,
	"digest" boolean DEFAULT false NOT NULL,
	"invites" boolean DEFAULT false NOT NULL,
	"bound_month" boolean DEFAULT false NOT NULL,
	"product_notes" boolean DEFAULT false NOT NULL,
	"paused_until" date,
	"updated_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "email_preferences_cadence_shape" CHECK ("email_preferences"."line_cadence" IN ('off', 'weekly', 'daily')),
	CONSTRAINT "email_preferences_window_shape" CHECK ("email_preferences"."line_window" IS NULL OR "email_preferences"."line_window" IN ('morning', 'evening')),
	CONSTRAINT "email_preferences_window_only_when_on" CHECK ("email_preferences"."line_cadence" <> 'off' OR "email_preferences"."line_window" IS NULL),
	CONSTRAINT "email_preferences_updated_at_minute" CHECK ("email_preferences"."updated_at" = date_trunc('minute', "email_preferences"."updated_at"))
);
--> statement-breakpoint
CREATE TABLE "email_send_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"stream" text NOT NULL,
	"template_key" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"provider_id" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "email_send_queue_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "email_send_queue_stream_shape" CHECK ("email_send_queue"."stream" IN ('line', 'digest', 'invites', 'bound-month', 'product-notes')),
	CONSTRAINT "email_send_queue_status_shape" CHECK ("email_send_queue"."status" IN ('queued', 'sent', 'failed', 'suppressed', 'skipped')),
	CONSTRAINT "email_send_queue_attempts_nonnegative" CHECK ("email_send_queue"."attempts" >= 0),
	CONSTRAINT "email_send_queue_scheduled_for_minute" CHECK ("email_send_queue"."scheduled_for" = date_trunc('minute', "email_send_queue"."scheduled_for")),
	CONSTRAINT "email_send_queue_sent_at_minute" CHECK ("email_send_queue"."sent_at" = date_trunc('minute', "email_send_queue"."sent_at")),
	CONSTRAINT "email_send_queue_created_at_minute" CHECK ("email_send_queue"."created_at" = date_trunc('minute', "email_send_queue"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "email_suppressions" (
	"email_hmac" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "email_suppressions_reason_shape" CHECK ("email_suppressions"."reason" IN ('bounce', 'complaint')),
	CONSTRAINT "email_suppressions_created_at_minute" CHECK ("email_suppressions"."created_at" = date_trunc('minute', "email_suppressions"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "email_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_event_id" text NOT NULL,
	"provider_id" text,
	"email_hmac" text,
	"template_key" text,
	"stream" text,
	"kind" text NOT NULL,
	"bounce_subtype" text,
	"created_at" timestamp with time zone DEFAULT date_trunc('minute', now()) NOT NULL,
	CONSTRAINT "email_webhook_events_provider_event_id_unique" UNIQUE("provider_event_id"),
	CONSTRAINT "email_webhook_events_kind_shape" CHECK ("email_webhook_events"."kind" IN ('hard_bounce', 'soft_bounce', 'undetermined_bounce', 'complaint', 'provider_failed', 'provider_suppressed')),
	CONSTRAINT "email_webhook_events_stream_shape" CHECK ("email_webhook_events"."stream" IS NULL OR "email_webhook_events"."stream" IN ('line', 'digest', 'invites', 'bound-month', 'product-notes')),
	CONSTRAINT "email_webhook_events_created_at_minute" CHECK ("email_webhook_events"."created_at" = date_trunc('minute', "email_webhook_events"."created_at"))
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_marks" ADD CONSTRAINT "hand_marks_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "writer_profiles" ADD CONSTRAINT "writer_profiles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "writer_profiles" ADD CONSTRAINT "writer_profiles_current_hand_mark_id_hand_marks_id_fk" FOREIGN KEY ("current_hand_mark_id") REFERENCES "public"."hand_marks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stitches" ADD CONSTRAINT "stitches_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stitches" ADD CONSTRAINT "stitches_hand_mark_id_hand_marks_id_fk" FOREIGN KEY ("hand_mark_id") REFERENCES "public"."hand_marks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stitches" ADD CONSTRAINT "stitches_parent_thread_fk" FOREIGN KEY ("thread_id","parent_stitch_id") REFERENCES "public"."stitches"("thread_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strand_knots" ADD CONSTRAINT "strand_knots_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strand_knots" ADD CONSTRAINT "strand_knots_end_thread_fk" FOREIGN KEY ("thread_id","end_stitch_id") REFERENCES "public"."stitches"("thread_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_follower_id_user_id_fk" FOREIGN KEY ("follower_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follows" ADD CONSTRAINT "follows_following_id_user_id_fk" FOREIGN KEY ("following_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keeps" ADD CONSTRAINT "keeps_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keeps" ADD CONSTRAINT "keeps_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_blocks" ADD CONSTRAINT "thread_blocks_blocker_id_user_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_blocks" ADD CONSTRAINT "thread_blocks_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_id_user_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_stitch_id_stitches_id_fk" FOREIGN KEY ("stitch_id") REFERENCES "public"."stitches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_markers" ADD CONSTRAINT "read_markers_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_markers" ADD CONSTRAINT "read_markers_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_markers" ADD CONSTRAINT "read_markers_last_stitch_id_stitches_id_fk" FOREIGN KEY ("last_stitch_id") REFERENCES "public"."stitches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_inviter_id_user_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_invitee_id_user_id_fk" FOREIGN KEY ("invitee_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_user_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_stitch_id_stitches_id_fk" FOREIGN KEY ("stitch_id") REFERENCES "public"."stitches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_hand_mark_id_hand_marks_id_fk" FOREIGN KEY ("hand_mark_id") REFERENCES "public"."hand_marks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_stitch_id_stitches_id_fk" FOREIGN KEY ("stitch_id") REFERENCES "public"."stitches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_hand_mark_id_hand_marks_id_fk" FOREIGN KEY ("hand_mark_id") REFERENCES "public"."hand_marks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_attempts" ADD CONSTRAINT "moderation_attempts_stitch_id_stitches_id_fk" FOREIGN KEY ("stitch_id") REFERENCES "public"."stitches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_review_jobs" ADD CONSTRAINT "moderation_review_jobs_stitch_id_stitches_id_fk" FOREIGN KEY ("stitch_id") REFERENCES "public"."stitches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_review_jobs" ADD CONSTRAINT "moderation_review_jobs_verdict_id_moderation_verdicts_id_fk" FOREIGN KEY ("verdict_id") REFERENCES "public"."moderation_verdicts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_review_jobs" ADD CONSTRAINT "jobs_review_text_fk" FOREIGN KEY ("review_text_id") REFERENCES "public"."moderation_review_texts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_review_texts" ADD CONSTRAINT "moderation_review_texts_attempt_id_moderation_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."moderation_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_review_texts" ADD CONSTRAINT "moderation_review_texts_writer_id_user_id_fk" FOREIGN KEY ("writer_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_text_cache" ADD CONSTRAINT "moderation_text_cache_writer_id_user_id_fk" FOREIGN KEY ("writer_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_verdicts" ADD CONSTRAINT "moderation_verdicts_stitch_id_stitches_id_fk" FOREIGN KEY ("stitch_id") REFERENCES "public"."stitches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_spool" ADD CONSTRAINT "daily_spool_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_tags" ADD CONSTRAINT "thread_tags_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_tags" ADD CONSTRAINT "thread_tags_tag_id_tags_name_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("name") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_stats_snapshots" ADD CONSTRAINT "public_stats_snapshots_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_consents" ADD CONSTRAINT "email_consents_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_preferences" ADD CONSTRAINT "email_preferences_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_send_queue" ADD CONSTRAINT "email_send_queue_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_user_id_provider_id_unique" ON "account" USING btree ("user_id","provider_id");--> statement-breakpoint
CREATE INDEX "account_provider_id_account_id_idx" ON "account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "passkey_user_id_idx" ON "passkey" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "passkey_credential_id_unique" ON "passkey" USING btree ("credential_id");--> statement-breakpoint
CREATE UNIQUE INDEX "session_token_unique" ON "session" USING btree ("token");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_email_unique" ON "user" USING btree ("email");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "hand_marks_user_version_unique" ON "hand_marks" USING btree ("user_id","version");--> statement-breakpoint
CREATE INDEX "writer_profiles_pen_name_trgm_idx" ON "writer_profiles" USING gin ("pen_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "threads_open_feed_idx" ON "threads" USING btree ("lang","last_stitch_at" DESC NULLS LAST,"id") WHERE "threads"."knotted_at" IS NULL AND "threads"."hidden_at" IS NULL;--> statement-breakpoint
CREATE INDEX "threads_knotted_feed_idx" ON "threads" USING btree ("lang","last_stitch_at" DESC NULLS LAST,"id") WHERE "threads"."knotted_at" IS NOT NULL AND "threads"."hidden_at" IS NULL;--> statement-breakpoint
CREATE INDEX "threads_opener_hand_id_idx" ON "threads" USING btree ("opener_hand_id");--> statement-breakpoint
CREATE INDEX "threads_title_trgm_idx" ON "threads" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "stitches_thread_seq_unique" ON "stitches" USING btree ("thread_id","seq");--> statement-breakpoint
CREATE INDEX "stitches_thread_parent_idx" ON "stitches" USING btree ("thread_id","parent_stitch_id");--> statement-breakpoint
CREATE INDEX "stitches_text_trgm_idx" ON "stitches" USING gin ("text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "stitches_profile_idx" ON "stitches" USING btree ("display_pen_name","created_at" DESC NULLS LAST,"thread_id");--> statement-breakpoint
CREATE INDEX "keeps_thread_id_idx" ON "keeps" USING btree ("thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_knotted_unique" ON "notifications" USING btree ("recipient_id","kind","thread_id") WHERE "notifications"."kind" = 'knotted';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_invited_unique" ON "notifications" USING btree ("recipient_id","thread_id") WHERE "notifications"."kind" = 'invited';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_stitched_unique" ON "notifications" USING btree ("recipient_id","kind","stitch_id") WHERE "notifications"."kind" = 'stitched';--> statement-breakpoint
CREATE INDEX "notifications_recipient_created_idx" ON "notifications" USING btree ("recipient_id","created_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("recipient_id","created_at" DESC NULLS LAST,"id") WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invites_thread_inviter_invitee_unique" ON "invites" USING btree ("thread_id","inviter_id","invitee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reports_open_stitch_unique" ON "reports" USING btree ("reporter_id","stitch_id") WHERE "reports"."status" = 'open' AND "reports"."stitch_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "reports_open_mark_unique" ON "reports" USING btree ("reporter_id","hand_mark_id") WHERE "reports"."status" = 'open' AND "reports"."hand_mark_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "reports_status_created_idx" ON "reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "moderation_actions_stitch_seq_idx" ON "moderation_actions" USING btree ("stitch_id","seq");--> statement-breakpoint
CREATE INDEX "moderation_attempts_created_idx" ON "moderation_attempts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "moderation_attempts_stitch_idx" ON "moderation_attempts" USING btree ("stitch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "moderation_review_jobs_live_unique" ON "moderation_review_jobs" USING btree ("stitch_id") WHERE "moderation_review_jobs"."status" IN ('pending','processing');--> statement-breakpoint
CREATE INDEX "moderation_review_jobs_drain_idx" ON "moderation_review_jobs" USING btree ("status","run_after","created_at");--> statement-breakpoint
CREATE INDEX "moderation_review_texts_created_idx" ON "moderation_review_texts" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "moderation_text_cache_global_unique" ON "moderation_text_cache" USING btree ("text_hash","form") WHERE "moderation_text_cache"."scope" = 'global';--> statement-breakpoint
CREATE UNIQUE INDEX "moderation_text_cache_writer_unique" ON "moderation_text_cache" USING btree ("text_hash","form","writer_id") WHERE "moderation_text_cache"."scope" = 'writer';--> statement-breakpoint
CREATE INDEX "moderation_verdicts_stitch_tier_created_idx" ON "moderation_verdicts" USING btree ("stitch_id","tier","created_at");--> statement-breakpoint
CREATE INDEX "moderation_verdicts_created_model_idx" ON "moderation_verdicts" USING btree ("created_at","model");--> statement-breakpoint
CREATE INDEX "tags_name_trgm_idx" ON "tags" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "thread_tags_tag_thread_idx" ON "thread_tags" USING btree ("tag_id","thread_id");--> statement-breakpoint
CREATE INDEX "rate_limit_windows_expires_at_idx" ON "rate_limit_windows" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "email_consents_open_unique" ON "email_consents" USING btree ("user_id","stream") WHERE "email_consents"."withdrawn_at" IS NULL;--> statement-breakpoint
CREATE INDEX "email_consents_hmac_idx" ON "email_consents" USING btree ("email_hmac","granted_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_consents_user_idx" ON "email_consents" USING btree ("user_id","stream");--> statement-breakpoint
CREATE INDEX "email_log_hmac_created_idx" ON "email_log" USING btree ("email_hmac","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_send_queue_due_idx" ON "email_send_queue" USING btree ("status","scheduled_for","id");--> statement-breakpoint
CREATE INDEX "email_send_queue_user_idx" ON "email_send_queue" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_webhook_events_hmac_created_idx" ON "email_webhook_events" USING btree ("email_hmac","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_webhook_events_stream_kind_created_idx" ON "email_webhook_events" USING btree ("stream","kind","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "email_webhook_events_provider_idx" ON "email_webhook_events" USING btree ("provider_id");