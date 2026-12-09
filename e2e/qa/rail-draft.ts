import {expect, type Page} from '@playwright/test';
import type {DesktopApi} from '@/shared/desktop-api';

// The rail leaves out an untouched draft, so a test that needs its row names it first.
export async function showDraftInRail(page: Page, title = 'draft fixture') {
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const ui = await (
					window as unknown as {desktop: DesktopApi}
				).desktop.getUiState({});
				return ui.ok && !!ui.value.activeThreadId;
			}),
		)
		.toBe(true);
	const renamed = await page.evaluate(async title => {
		const {desktop} = window as unknown as {desktop: DesktopApi};
		const ui = await desktop.getUiState({});
		if (!ui.ok || !ui.value.activeProjectId || !ui.value.activeThreadId)
			throw new Error('Expected a selected desktop thread');
		return desktop.renameThread({
			projectId: ui.value.activeProjectId,
			threadId: ui.value.activeThreadId,
			title,
		});
	}, title);
	expect(renamed.ok).toBe(true);
	const row = page.locator('.thread-row[data-selected="true"]');
	await expect(row.locator('.thread-title')).toHaveText(title);
	return row;
}

export async function activeThreadId(page: Page) {
	return page.evaluate(async () => {
		const ui = await (
			window as unknown as {desktop: DesktopApi}
		).desktop.getUiState({});
		return ui.ok ? ui.value.activeThreadId : null;
	});
}
