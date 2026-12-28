/// <reference lib="dom" />
import {ipcRenderer} from 'electron';
import {FOLDER_TRUST, type FolderReview} from '@/shared/folder-trust';

function element(id: string) {
	const target = document.getElementById(id);
	if (!target) throw new Error('Missing folder review control');
	return target;
}

ipcRenderer.once(
	FOLDER_TRUST.present,
	(_event, details: FolderReview, light: boolean) => {
		const modal = document.querySelector('dialog');
		if (!modal || !document.styleSheets.length) return;
		document.documentElement.dataset.theme = light ? 'light' : 'dark';
		const cancel = element('cancel');
		const accept = element('trust');
		if (process.platform === 'win32') cancel.before(accept);
		element('title').textContent = {
			'not-trusted': 'Trust this folder?',
			changed: 'Project settings changed',
			'needs-re-approval': 'Review this folder again',
		}[details.reason];
		element('root').textContent = details.root;
		element('summary').textContent =
			details.summary ?? 'No project tools or startup code reported.';
		element('reason').textContent = {
			'not-trusted': '',
			changed: 'Review the current settings before trusting this folder again.',
			'needs-re-approval': 'Nanocoder’s trust checks changed after an upgrade.',
		}[details.reason];
		const answer = (choice: 'cancel' | 'trust') => {
			void ipcRenderer.invoke(FOLDER_TRUST.respond, {answer: choice});
		};
		accept.addEventListener('click', event => {
			if (event.isTrusted && document.hasFocus()) answer('trust');
		});
		cancel.addEventListener('click', () => answer('cancel'));
		element('close').addEventListener('click', () => answer('cancel'));
		modal.addEventListener('cancel', event => {
			event.preventDefault();
			answer('cancel');
		});
		document.addEventListener('keydown', event => {
			if (event.metaKey && event.key === '.') {
				event.preventDefault();
				answer('cancel');
			}
			if (event.repeat && (event.key === 'Enter' || event.key === ' '))
				event.preventDefault();
		});
		modal.showModal();
		cancel.focus();
		const measure = () => {
			const height = Math.ceil(
				element('body').getBoundingClientRect().height +
					element('actions').getBoundingClientRect().height,
			);
			void ipcRenderer.invoke(FOLDER_TRUST.respond, {height});
		};
		new ResizeObserver(measure).observe(element('body'));
		measure();
	},
);
