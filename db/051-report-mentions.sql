-- A content report's kept copy of an entry's or reply's text holds the place
-- of each member it mentions, by UTF-16 code-unit offsets into the copy,
-- including one hidden from the reporter, whose saved name the copy shows as
-- plain text. Account deletion takes the member's name out of each copy and
-- drops their place (docs/data-and-access.md#content-reports, issue #763).
-- Reports filed before this release hold no places and get none: mentions
-- reached production with 049-mentions.sql at 22:48 PST on 2026-12-10, and
-- production held no reports at all 26 minutes later. The previous release,
-- which ignores the column, files reports with none.
ALTER TABLE content_report ADD COLUMN mentions jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(mentions)='array');
-- Erasure holds the write lock, so it finds the copies that mention a member
-- through this index.
CREATE INDEX content_report_mentions ON content_report USING gin (mentions jsonb_path_ops);
