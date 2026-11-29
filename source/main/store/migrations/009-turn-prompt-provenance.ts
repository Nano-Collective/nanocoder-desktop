export const turnPromptProvenanceSql = `
ALTER TABLE thread_turn_identity
ADD COLUMN input_kind TEXT NOT NULL DEFAULT 'unknown'
	CHECK (input_kind IN ('unknown', 'typed-only', 'with-attachments'));
ALTER TABLE thread_turn_identity ADD COLUMN prompt_tag TEXT
	CHECK (prompt_tag IS NULL OR (
		input_kind = 'typed-only' AND length(prompt_tag) = 64 AND prompt_tag NOT GLOB '*[^0-9a-f]*'
	));
`;
