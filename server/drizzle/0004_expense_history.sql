CREATE TABLE "expense_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business" "expense_for" NOT NULL,
	"expense_date" date NOT NULL,
	"category" text NOT NULL,
	"amount" integer NOT NULL,
	"import_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "expense_history_date_idx" ON "expense_history" USING btree ("expense_date");