-- Migration 065 replaced this view with bell_notification and kept it for the
-- release before it. Every retained release reads bell_notification, so drop
-- it (#971). Databases without it are unchanged.
DROP VIEW IF EXISTS visible_notification;
