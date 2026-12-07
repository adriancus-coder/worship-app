-- A screen fixed on the live translation ("Ce arată acest ecran", /screens): fixed_source ''
-- = the screen follows the projector, as before; 'translation' = it always shows the
-- translated text (bridge, SV -> worship) in fixed_lang (one of the bridge's target
-- languages), flowing, at text_size ('s' | 'm' | 'l'). The main projector source is never
-- changed by this.
ALTER TABLE screens ADD COLUMN fixed_source TEXT NOT NULL DEFAULT '' CHECK (fixed_source IN ('', 'translation'));
ALTER TABLE screens ADD COLUMN fixed_lang TEXT;
ALTER TABLE screens ADD COLUMN text_size TEXT NOT NULL DEFAULT 'm' CHECK (text_size IN ('s', 'm', 'l'));
