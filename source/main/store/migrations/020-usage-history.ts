export const usageHistorySql = `
CREATE TABLE usage_settings (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
	since INTEGER,
	generation INTEGER NOT NULL
) STRICT;
INSERT INTO usage_settings VALUES (1, 0, NULL, 0);
CREATE TABLE usage_turn (
	turn_id TEXT PRIMARY KEY REFERENCES turn_summary(id) ON DELETE CASCADE,
	ended_at INTEGER NOT NULL,
	provider TEXT CHECK (length(provider) <= 128),
	model TEXT CHECK (length(model) <= 128),
	tokens INTEGER CHECK (tokens BETWEEN 1 AND 9007199254740991),
	estimate REAL CHECK (estimate > 0 AND estimate <= 9007199254740991)
) STRICT;
CREATE INDEX usage_by_date ON usage_turn(ended_at);
`;
