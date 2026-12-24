// One local profile that never leaves this device (DEC-59).
export const localProfileSql = `
CREATE TABLE local_profile (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	name TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 64),
	role TEXT CHECK (role IS NULL OR role IN ('engineer', 'designer', 'researcher', 'other')),
	avatar_seed TEXT NOT NULL CHECK (
		length(avatar_seed) = 32 AND avatar_seed NOT GLOB '*[^0-9a-f]*'
	),
	avatar_image INTEGER NOT NULL DEFAULT 0 CHECK (avatar_image IN (0, 1))
) STRICT;
INSERT INTO local_profile (id, name, role, avatar_seed, avatar_image)
	VALUES (1, NULL, NULL, lower(hex(randomblob(16))), 0);
`;
