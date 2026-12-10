CREATE TABLE "agr_data_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"registration_number" varchar(10) NOT NULL,
	"scope" varchar(30) NOT NULL,
	"result" varchar(20) NOT NULL,
	"famic_import_id" uuid,
	"source_url" text,
	"source_sha256" varchar(64),
	"note" text,
	"checked_by" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stale_at" timestamp with time zone,
	"stale_import_id" uuid
);
--> statement-breakpoint
CREATE TABLE "agr_famic_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_name" text NOT NULL,
	"source_date" date,
	"fetched_at" timestamp with time zone NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"files" jsonb NOT NULL,
	"pesticide_count" integer NOT NULL,
	"usage_rule_count" integer NOT NULL,
	"added_count" integer NOT NULL,
	"changed_count" integer NOT NULL,
	"expired_count" integer NOT NULL,
	"expire_applied" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agr_data_verifications" ADD CONSTRAINT "agr_data_verifications_registration_number_agr_pesticides_registration_number_fk" FOREIGN KEY ("registration_number") REFERENCES "public"."agr_pesticides"("registration_number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agr_data_verifications" ADD CONSTRAINT "agr_data_verifications_famic_import_id_agr_famic_imports_id_fk" FOREIGN KEY ("famic_import_id") REFERENCES "public"."agr_famic_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agr_data_verifications" ADD CONSTRAINT "agr_data_verifications_stale_import_id_agr_famic_imports_id_fk" FOREIGN KEY ("stale_import_id") REFERENCES "public"."agr_famic_imports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agr_data_verifications_reg_stale" ON "agr_data_verifications" USING btree ("registration_number","stale_at");--> statement-breakpoint
CREATE INDEX "idx_agr_data_verifications_checked_at" ON "agr_data_verifications" USING btree ("checked_at");--> statement-breakpoint
CREATE INDEX "idx_agr_famic_imports_imported_at" ON "agr_famic_imports" USING btree ("imported_at");