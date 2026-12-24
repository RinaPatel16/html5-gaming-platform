-- GD-005: languages a game's own text is available in (ISO 639-1). Originals are English for now.
ALTER TABLE games ADD COLUMN languages text[] NOT NULL DEFAULT '{en}';
CREATE INDEX games_languages_idx ON games USING gin (languages);
