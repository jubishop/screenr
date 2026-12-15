-- Paged feed and profile reads place each entry by its replies, joining
-- comment on the entry it belongs to: entryOf in src/server/feed.ts, the first
-- non-null of its entry columns. No index matched that expression, so every
-- read scanned the whole comment table, every circle's replies, and its cost
-- grew with all members' comments rather than the reader's circle (#581).
-- This index must match entryOf exactly, so a new entry column replaces it.
-- Migrations run in one transaction, so CONCURRENTLY is unavailable; the
-- table is small enough that the build blocks its writes only briefly. The
-- previous release's reads use it too.
CREATE INDEX comment_entry ON comment((coalesce(feed_item_id,title_comment_id,
  watch_progress_id,review_id,discussion_post_id,top_ten_entry_id)));
