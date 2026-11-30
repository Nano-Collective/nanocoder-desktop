import type {Page} from '@playwright/test';

export const workbenchToggle = (page: Page) =>
	page.getByRole('button', {name: 'Toggle workbench', exact: true});

export async function openWorkbenchTab(page: Page, name: 'files' | 'browser') {
	await workbenchToggle(page).click();
	await page.getByRole('tab', {name, exact: true}).click();
}
