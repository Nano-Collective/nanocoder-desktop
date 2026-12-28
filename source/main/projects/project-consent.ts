import type {MessageBoxOptions} from 'electron';
import {IpcFailure} from '@/main/ipc/handle-request';
import {untilAborted} from '@/main/nanocoder/abort';
import type {TrustRefusal} from '@/main/nanocoder/trust';
import {readTrustSummary} from '@/main/projects/trust-summary';
import type {FolderReview} from '@/shared/folder-trust';

interface ConsentOptions {
	root: string;
	refusal: TrustRefusal;
	signal: AbortSignal;
	review?(details: FolderReview): Promise<boolean | undefined>;
	ask(options: MessageBoxOptions): Promise<number>;
}

function visibleText(text: string): string {
	return text.replace(
		/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,
		character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
	);
}

export async function confirmProjectTrust(
	options: ConsentOptions,
): Promise<boolean> {
	const {root, refusal, signal} = options;
	signal.throwIfAborted();
	// With Nanocoder's own report, saving the trust re-checks the folder, so only the legacy path needs its own summary.
	const {reviewed} = refusal;
	if (reviewed?.status === 'trusted') return false;
	const reason = reviewed?.status ?? refusal.reason;
	const folder = visibleText(root);
	const declarations = reviewed?.summary ? visibleText(reviewed.summary) : null;
	if (reviewed && options.review) {
		const decision = await untilAborted(
			options.review({
				root: folder,
				reason,
				summary: declarations,
			}),
			signal,
		);
		signal.throwIfAborted();
		if (decision !== undefined) return decision;
	}
	const summary = reviewed
		? undefined
		: await untilAborted(readTrustSummary(root), signal);
	signal.throwIfAborted();
	const title = {
		'not-trusted': 'trust this project folder?',
		changed: 'trust this changed folder?',
		'needs-re-approval': 'approve this folder again?',
	}[reason];
	const response = await untilAborted(
		options.ask({
			type: 'question',
			title,
			message: reason === refusal.reason ? visibleText(refusal.summary) : title,
			detail: [
				`canonical root · resolved folder\n${folder}`,
				'trusting this folder allows project-defined code to run on this computer. Provider endpoints may receive prompts and code.',
				summary?.details ??
					declarations ??
					'this folder contains nothing that Nanocoder runs.',
			].join('\n\n'),
			buttons: ['trust folder and open', 'cancel'],
			defaultId: 1,
			cancelId: 1,
			noLink: true,
		}),
		signal,
	);
	signal.throwIfAborted();
	if (response !== 0) return false;
	if (!summary) return true;
	const current = await untilAborted(readTrustSummary(root), signal);
	signal.throwIfAborted();
	if (current.fingerprint !== summary.fingerprint)
		throw new IpcFailure(
			'DENIED',
			'Project declarations changed while asking for trust; review and try again',
		);
	return true;
}
