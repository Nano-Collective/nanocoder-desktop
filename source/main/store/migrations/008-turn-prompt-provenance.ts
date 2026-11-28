export const turnPromptProvenanceSql = `
ALTER TABLE thread_turn_identity
ADD COLUMN input_kind TEXT NOT NULL DEFAULT 'unknown'
	CHECK (input_kind IN ('unknown', 'typed-only', 'with-attachments'));
`;
