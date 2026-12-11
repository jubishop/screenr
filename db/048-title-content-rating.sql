-- A title's US content rating, such as PG-13 or TV-MA, stored with the title
-- details it arrives with (docs/title-catalog.md#content-rating-implementation).
-- NULL means TMDB gave no usable US rating. Titles stored before this
-- migration pick up theirs at their next details refresh. The previous
-- release ignores this column.
ALTER TABLE title ADD COLUMN content_rating text;
