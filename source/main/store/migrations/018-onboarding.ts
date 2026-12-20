export const onboardingSql = `
ALTER TABLE setting RENAME TO setting_before_onboarding;
CREATE TABLE setting (
	key TEXT PRIMARY KEY CHECK (key IN (
		'publicBrowsingEnabled', 'defaultMode', 'editor', 'nanocoderOverridePath',
		'theme', 'browserProfiles', 'browserAssignments', 'nanocoderBrowserEnabled',
		'browserAllowedSites', 'browserDefaultUrl', 'terminalAutoStart', 'bodyFont', 'codeFont',
		'keyboardBindings', 'showTokenUsage', 'onboardingCompleted'
	)),
	value TEXT NOT NULL CHECK (json_valid(value))
) STRICT;
INSERT INTO setting (key, value) SELECT key, value FROM setting_before_onboarding;
-- A database with a project or a saved setting belongs to someone who has used the desktop already.
INSERT INTO setting (key, value)
	SELECT 'onboardingCompleted', 'true'
	WHERE EXISTS (SELECT 1 FROM project) OR EXISTS (SELECT 1 FROM setting_before_onboarding);
DROP TABLE setting_before_onboarding;
`;
