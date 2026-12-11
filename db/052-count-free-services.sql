-- Whether free and ad-supported options from any service count toward what
-- the member can watch, private like their saved services and on by default
-- (docs/title-availability.md#viewing-access). The previous release ignores
-- it and counts every free option.
ALTER TABLE profile ADD COLUMN count_free_services boolean NOT NULL DEFAULT true;
