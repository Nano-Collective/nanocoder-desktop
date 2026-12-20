// One hidden standalone workspace beside the user's projects (DEC-62).
export const projectScopeSql = `
ALTER TABLE project ADD COLUMN scope TEXT NOT NULL DEFAULT 'project'
	CHECK (scope IN ('project', 'standalone'));
CREATE UNIQUE INDEX project_single_standalone ON project (scope)
	WHERE scope = 'standalone';
`;
