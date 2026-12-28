export const FOLDER_TRUST = {
	present: 'folder-trust:present',
	respond: 'folder-trust:respond',
} as const;

export interface FolderReview {
	root: string;
	reason: 'not-trusted' | 'changed' | 'needs-re-approval';
	summary: string | null;
}
