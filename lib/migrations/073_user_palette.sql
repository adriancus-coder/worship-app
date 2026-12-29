-- The shade of the colours per user ("Nuanță"): NULL = the church default (admin setting
-- palette_default, 'neutral' unless set), 'neutral' or 'warm' (lib/theme.js PALETTES).
ALTER TABLE users ADD COLUMN palette TEXT CHECK (palette IN ('neutral', 'warm'));
