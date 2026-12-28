import {
	ArrowRight,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronUp,
	CornerDownLeft,
	ListChecks,
	Pencil,
	Square,
} from 'lucide-react';
import * as React from 'react';
import {focusedInAnotherChat} from '@/renderer/chat-focus';
import {
	MAX_ANSWER_LENGTH,
	type PermissionRequestInfo,
	type QuestionAnswer,
	type RequestAnswer,
	type UserQuestion,
} from '@/shared/ipc';

interface Draft {
	answers: QuestionAnswer[];
	index: number;
	stage: 'step' | 'review' | 'edit';
	editing?: QuestionAnswer;
}

const drafts = new Map<string, Draft>();
const emptyDraft: Draft = {answers: [], index: 0, stage: 'step'};
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function forgetQuestion(id: string) {
	drafts.delete(id);
}

function value(question: UserQuestion, answer?: QuestionAnswer) {
	if (!answer) return '';
	return 'choice' in answer
		? question.options[answer.choice]
		: answer.text.trim();
}

export function QuestionPanel({
	request,
	busy,
	error,
	expanded,
	toggle,
	onCancel,
	submit,
	children,
}: React.PropsWithChildren<{
	request: PermissionRequestInfo;
	busy: boolean;
	error?: string;
	expanded: boolean;
	toggle(): void;
	onCancel?(): void;
	submit(answer: RequestAnswer): void;
}>) {
	const questions = request.questions ?? [
		{
			title: 'Nanocoder needs a choice',
			prompt: request.title,
			options: request.options.map(option => option.name),
			freeform: false,
		},
	];
	const draft = React.useSyncExternalStore(
		subscribe,
		() => drafts.get(request.id) ?? emptyDraft,
		() => emptyDraft,
	);
	const setDraft = (next: Draft) => {
		drafts.set(request.id, next);
		for (const listener of listeners) listener();
	};
	const {answers, index, stage, editing} = draft;
	const question = questions[index];
	const count = questions.length;
	const review = stage === 'review';
	const current = editing ?? answers[index];
	const typed = current && 'text' in current ? current.text : '';
	const ready = !!value(question, current);
	const [invalid, setInvalid] = React.useState(false);
	const id = React.useId();
	const header = React.useRef<HTMLButtonElement>(null);
	const input = React.useRef<HTMLTextAreaElement>(null);
	const sheet = React.useRef<HTMLDivElement>(null);
	const focusHeader = React.useCallback(() => {
		header.current?.focus({preventScroll: true});
		if (sheet.current) sheet.current.scrollTop = 0;
	}, []);
	React.useLayoutEffect(() => {
		if (
			!document.querySelector('dialog:modal') &&
			!focusedInAnotherChat(header.current)
		)
			focusHeader();
	}, [focusHeader]);
	const move = (next: Draft) => {
		setInvalid(false);
		setDraft(next);
		focusHeader();
	};
	const replace = (answer: QuestionAnswer) => {
		const next = [...answers];
		next[index] = answer;
		return next;
	};
	const change = (answer: QuestionAnswer) => {
		setInvalid(false);
		setDraft(
			editing
				? {...draft, editing: answer}
				: {...draft, answers: replace(answer)},
		);
	};
	const advance = (answer?: QuestionAnswer) => {
		if (busy) return;
		if (!answer || !value(question, answer)) {
			setInvalid(true);
			input.current?.focus();
			return;
		}
		const next = replace(answer);
		const check = editing || index + 1 === count;
		move({
			answers: next,
			stage: check ? 'review' : 'step',
			index: check ? index : index + 1,
		});
		if (!expanded) toggle();
	};
	const pick = (choice: number) =>
		editing ? change({choice}) : advance({choice});
	const send = () => {
		if (
			busy ||
			!review ||
			!expanded ||
			!questions.every((q, i) => value(q, answers[i]))
		)
			return;
		if (request.questions) submit(answers);
		else if ('choice' in answers[0])
			submit(request.options[answers[0].choice].id);
	};
	const fold = () => {
		if (busy) return;
		setInvalid(false);
		toggle();
		focusHeader();
	};
	const keyboard = (event: React.KeyboardEvent<HTMLDialogElement>) => {
		if (busy || event.defaultPrevented || event.nativeEvent.isComposing) return;
		if (event.key === 'Escape' && expanded) {
			event.preventDefault();
			event.stopPropagation();
			fold();
			return;
		}
		if (!expanded || review || event.ctrlKey || event.metaKey || event.shiftKey)
			return;
		const typing = event.target === input.current;
		if (
			!event.altKey &&
			!typing &&
			(event.key === 'ArrowDown' || event.key === 'ArrowUp')
		) {
			const rows = Array.from(
				event.currentTarget.querySelectorAll<HTMLButtonElement>(
					'.question-choice',
				),
			);
			if (!rows.length) return;
			event.preventDefault();
			const at = rows.findIndex(row => row === document.activeElement);
			const down = event.key === 'ArrowDown';
			const next =
				at < 0
					? down
						? 0
						: rows.length - 1
					: (at + (down ? 1 : -1) + rows.length) % rows.length;
			rows[next].focus();
			return;
		}
		if (
			event.repeat ||
			event.altKey !== question.freeform ||
			(typing && !event.altKey)
		)
			return;
		const key = event.altKey ? event.code.replace(/^Digit/, '') : event.key;
		const choice = Number(key) - 1;
		if (/^[1-6]$/.test(key) && choice < question.options.length) {
			event.preventDefault();
			pick(choice);
		}
	};
	const name = review
		? `Review your answer${count > 1 ? 's' : ''}`
		: question.title;
	const next = editing
		? 'Save answer'
		: index + 1 < count
			? 'Next'
			: count > 1
				? `Review all ${count}`
				: 'Review answer';
	return (
		<dialog
			open
			className="question-dialog question-banner"
			data-review={review}
			data-expanded={expanded}
			role="alertdialog"
			aria-modal="false"
			aria-label={
				request.questions ? 'Nanocoder questions' : 'Nanocoder needs a choice'
			}
			aria-describedby={[
				`${id}-title`,
				...(expanded && !review ? [`${id}-question`] : []),
				...(request.source?.kind === 'subagent' ? [`${id}-source`] : []),
			].join(' ')}
			onKeyDown={keyboard}
		>
			<div className="question-sheet" ref={sheet}>
				<button
					type="button"
					className="question-fold"
					ref={header}
					aria-label={
						expanded
							? review
								? 'Collapse review'
								: request.questions
									? 'Collapse question'
									: 'close choice'
							: review
								? 'Show review'
								: 'Show question'
					}
					title={expanded ? 'Collapse without answering (Esc)' : 'Expand'}
					aria-expanded={expanded}
					disabled={busy}
					onClick={fold}
				>
					{review && <ListChecks aria-hidden size={19} />}
					<span id={`${id}-title`} aria-live="polite">
						{editing ? 'Edit · ' : ''}
						<bdi>{!expanded && !review ? question.prompt : name}</bdi>
					</span>
					{count > 1 && (
						<span className="question-count">{`${review ? count : index + 1} / ${count}`}</span>
					)}
					{expanded ? (
						<ChevronDown size={16} aria-hidden />
					) : (
						<ChevronUp size={16} aria-hidden />
					)}
				</button>
				{request.source?.kind === 'subagent' && (
					<p id={`${id}-source`} className="approval-effect">
						subagent approval · parent run not reported; an approved tool may
						still fail afterwards
					</p>
				)}
				{expanded &&
					(review ? (
						<ol className="question-answers">
							{questions.map((q, i) => (
								<li key={i}>
									<span className="question-number" aria-hidden>
										{i + 1}
									</span>
									<div>
										<span title={q.prompt}>
											<bdi>
												{q.title === `Question ${i + 1}` || !request.questions
													? q.prompt
													: q.title}
											</bdi>
										</span>
										<p dir="auto">{value(q, answers[i])}</p>
									</div>
									<button
										type="button"
										aria-label={`Edit ${q.title}`}
										disabled={busy}
										onClick={() =>
											move({
												stage: 'edit',
												answers,
												index: i,
												editing: answers[i],
											})
										}
									>
										<Pencil size={13} aria-hidden />
										Edit
									</button>
								</li>
							))}
						</ol>
					) : (
						<>
							<p
								id={`${id}-question`}
								className="question-dialog-prompt"
								dir="auto"
							>
								{question.prompt}
							</p>
							<div
								className="question-choices"
								role="group"
								aria-labelledby={`${id}-question`}
							>
								{question.options.map((option, i) => (
									<button
										key={i}
										type="button"
										className="question-choice"
										aria-keyshortcuts={`${question.freeform ? 'Alt+' : ''}${i + 1}`}
										aria-pressed={
											!!current && 'choice' in current && current.choice === i
										}
										disabled={busy}
										onClick={() => pick(i)}
									>
										<bdi>{option}</bdi>
										<span aria-hidden="true">
											<kbd>
												{question.freeform ? 'Alt+' : ''}
												{i + 1}
											</kbd>
										</span>
									</button>
								))}
							</div>
						</>
					))}
			</div>
			{(expanded || (!review && question.freeform)) && (
				<div className="question-composer">
					{!review && question.freeform && (
						<textarea
							ref={input}
							rows={2}
							dir="auto"
							maxLength={MAX_ANSWER_LENGTH}
							aria-label={`Your answer for ${question.title}`}
							aria-invalid={invalid}
							aria-describedby={invalid ? `${id}-error` : undefined}
							value={typed}
							disabled={busy}
							placeholder={
								current && 'choice' in current
									? 'Type here to replace your selection…'
									: 'Or type your own answer…'
							}
							onChange={e => change({text: e.target.value})}
							onKeyDown={e => {
								if (
									e.key === 'Enter' &&
									!e.shiftKey &&
									!e.nativeEvent.isComposing
								) {
									e.preventDefault();
									if (!e.repeat) advance(current);
								}
							}}
						/>
					)}
					{error && <p role="alert">{error}</p>}
					{invalid && (
						<p role="alert" id={`${id}-error`}>
							{question.freeform
								? 'Pick one or type an answer.'
								: 'Choose an option above.'}
						</p>
					)}
					<div className="question-actions">
						{editing ? (
							<button
								type="button"
								disabled={busy}
								onClick={() => move({answers, index, stage: 'review'})}
							>
								Cancel
							</button>
						) : (
							(review || index > 0) && (
								<button
									type="button"
									disabled={busy}
									onClick={() =>
										move({
											answers,
											index: review ? count - 1 : index - 1,
											stage: 'step',
										})
									}
								>
									<ChevronLeft size={15} aria-hidden />
									Back
								</button>
							)
						)}
						<span className="question-hint">
							{review
								? 'Nothing sent yet.'
								: editing
									? 'Only this answer will change.'
									: !question.freeform
										? 'Choose an option or press its number.'
										: typed.trim()
											? 'Enter to continue'
											: count > 1
												? `You’ll review all ${count} before sending.`
												: 'You’ll review before sending.'}
						</span>
						{children}
						{onCancel && (
							<button
								type="button"
								className="question-stop"
								aria-label="cancel turn"
								title="Cancel turn"
								disabled={busy}
								onClick={onCancel}
							>
								<Square size={13} aria-hidden />
							</button>
						)}
						<button
							type="button"
							className="question-next"
							disabled={busy || (!review && !question.freeform && !ready)}
							onClick={review ? send : () => advance(current)}
						>
							{review
								? busy
									? 'Submitting…'
									: error
										? 'Retry'
										: count === 1
											? 'Submit answer'
											: 'Submit answers'
								: next}
							{editing ? (
								<Check size={15} aria-hidden />
							) : !review && typed.trim() ? (
								<CornerDownLeft size={14} aria-hidden />
							) : (
								<ArrowRight size={15} aria-hidden />
							)}
						</button>
					</div>
				</div>
			)}
		</dialog>
	);
}
