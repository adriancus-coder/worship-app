-- The shades are now 'navy' (the default), 'black' (the default until now, stored as 'neutral')
-- and 'warm'. Everyone starts on the new default once and can pick another shade again.
ALTER TABLE users DROP COLUMN palette;
ALTER TABLE users ADD COLUMN palette TEXT CHECK (palette IN ('navy', 'black', 'warm'));
DELETE FROM admin_settings WHERE key = 'palette_default';
