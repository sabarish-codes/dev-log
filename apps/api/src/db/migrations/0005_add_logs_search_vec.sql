-- Custom SQL migration file, put your code below! --
ALTER TABLE "logs"
ADD COLUMN "search_vec" tsvector GENERATED ALWAYS AS (
  to_tsvector(
    'simple',
    coalesce("title", '') || ' ' ||
    coalesce("error_msg", '') || ' ' ||
    coalesce("what_happened", '') || ' ' ||
    coalesce("fix_takeaway", '')
  )
) STORED;
--> statement-breakpoint
CREATE INDEX "logs_search_vec_gin_idx" ON "logs" USING gin ("search_vec");