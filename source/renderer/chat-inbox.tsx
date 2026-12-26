import {
	Check,
	Funnel,
	History,
	Inbox,
	Mail,
	MailOpen,
	Search,
	ShieldQuestion,
	SquarePen,
	X,
} from 'lucide-react';
import {
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import {SidebarMenu} from '@/renderer/sidebar-menu';
import type {SidebarRow} from '@/renderer/sidebar-organisation';
import {compactAge, untouchedThread} from '@/renderer/thread-rail-model';
import {Button} from '@/renderer/ui';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';

function pending(row: SidebarRow) {
	return row.thread.runState === 'waiting-approval';
}

function canMark(row: SidebarRow) {
	return (
		!pending(row) &&
		row.thread.runState !== 'running' &&
		(row.unsent || !untouchedThread(row.thread))
	);
}

function unread(row: SidebarRow) {
	return row.mark.unread && canMark(row);
}

export function useChatMarks(sidebar: SidebarThreads, selected: string | null) {
	const reminder = useRef<string | null>(null);
	useEffect(() => {
		const id = reminder.current;
		if (!id) return;
		const row = sidebar.byId.get(id);
		if (selected !== id || !row || !canMark(row)) reminder.current = null;
		else if (!row.mark.unread) sidebar.update(id, {unread: true});
	}, [selected, sidebar]);
	return (id: string) => {
		const row = sidebar.byId.get(id);
		if (!row || !canMark(row)) return;
		return {
			unread: !!row.mark.unread,
			toggle() {
				if (row.selected) reminder.current = row.mark.unread ? null : id;
				sidebar.update(id, {unread: !row.mark.unread, quiet: undefined});
			},
		};
	};
}

export interface ChatInboxData {
	sidebar: SidebarThreads;
	mark: ReturnType<typeof useChatMarks>;
	onThread(id: string): void;
	onNew?(): void;
	onHistory(): void;
}

export function InboxButton({
	sidebar,
	open,
	toggle,
	ref,
}: {
	ref: RefObject<HTMLButtonElement | null>;
	sidebar: SidebarThreads;
	open: boolean;
	toggle(): void;
}) {
	const approvals = sidebar.rows.filter(pending);
	const waiting = approvals.length;
	const count = sidebar.rows.filter(unread).length;
	const summary = [
		waiting ? `Needs you: ${waiting}` : '',
		count ? `Unread: ${count}` : '',
	]
		.filter(Boolean)
		.join(' · ');
	return (
		<Button
			type="button"
			className="workspace-tool-button inbox-trigger"
			ref={ref}
			aria-expanded={open}
			aria-label="Inbox"
			aria-description={summary || undefined}
			title={summary || 'Inbox'}
			onClick={toggle}
		>
			{approvals.some(row => !row.selected) && (
				<span className="inbox-needed">
					Approval needed{waiting > 1 ? ` (${waiting})` : ''}
				</span>
			)}
			<Inbox size={17} aria-hidden />
			{!!summary && <span className="inbox-dot" data-waiting={waiting > 0} />}
		</Button>
	);
}

const views = ['Recent', 'By project', 'Unread'] as const;
type View = (typeof views)[number];

export function ChatInbox({
	data,
	drawer,
	close,
}: {
	data: ChatInboxData;
	drawer: boolean;
	close(): void;
}) {
	const {sidebar, mark, onThread, onNew, onHistory} = data;
	const [view, setView] = useState<View>('Recent');
	const [search, setSearch] = useState('');
	const dialog = useRef<HTMLDialogElement>(null);
	const exit = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		const modal = dialog.current;
		modal?.showModal();
		exit.current?.focus({preventScroll: true});
		return () => modal?.close();
	}, []);
	const launch = (action: () => void) => {
		if (drawer) {
			dialog.current?.close();
			close();
		}
		action();
	};
	const waiting = sidebar.rows.filter(pending);
	const query = search.trim().toLowerCase();
	const rows = sidebar.rows.filter(row => {
		const {thread} = row;
		if (pending(row) || row.quiet || (!row.unsent && untouchedThread(thread)))
			return false;
		if (view === 'Unread' && !unread(row)) return false;
		return (
			!query ||
			[thread.title, sidebar.names.get(thread.projectId)].some(value =>
				value?.toLowerCase().includes(query),
			)
		);
	});
	const open = (row: SidebarRow) =>
		launch(() => {
			if (row.selected && unread(row)) mark(row.thread.id)?.toggle();
			onThread(row.thread.id);
		});
	const groups = new Map<string, SidebarRow[]>();
	if (view === 'By project')
		for (const row of rows) {
			const group = groups.get(row.thread.projectId);
			if (group) group.push(row);
			else groups.set(row.thread.projectId, [row]);
		}
	const chat = (row: SidebarRow) => {
		const {thread, selected} = row;
		const project = sidebar.names.get(thread.projectId);
		const review = pending(row);
		const reminder = mark(thread.id);
		const title = `${reminder?.unread ? 'Mark read' : 'Mark unread'}: ${thread.title}`;
		return (
			<div className="inbox-chat" data-selected={selected} key={thread.id}>
				<button
					type="button"
					className="inbox-open"
					data-review={review}
					onClick={() => open(row)}
					aria-current={selected ? 'page' : undefined}
					aria-description={reminder?.unread ? 'Unread' : undefined}
					title={thread.title}
				>
					{reminder?.unread && <span className="inbox-dot" />}
					<span className="inbox-title">{thread.title}</span>
					{(review || view !== 'By project') && <small>{project}</small>}
					{review ? (
						<span className="inbox-reason">Approval needed</span>
					) : (
						<time dateTime={thread.lastActivityAt}>
							{row.indicator === 'running'
								? 'Running'
								: compactAge(thread.lastActivityAt, sidebar.now)}
						</time>
					)}
				</button>
				{reminder && (
					<button
						type="button"
						className="inbox-mark"
						onClick={reminder.toggle}
						aria-label={title}
						title={title}
					>
						{reminder.unread ? (
							<MailOpen size={15} aria-hidden />
						) : (
							<Mail size={15} aria-hidden />
						)}
					</button>
				)}
			</div>
		);
	};
	const panel = (
		<section aria-label="Chat inbox" className="chat-inbox">
			<div className="inbox-actions">
				<button
					type="button"
					className="inbox-new"
					data-region-focus-target=""
					disabled={!onNew}
					onClick={() => onNew && launch(onNew)}
				>
					<SquarePen size={16} aria-hidden />
					New thread
				</button>
				<button
					type="button"
					className="inbox-close"
					ref={exit}
					title="Close inbox"
					aria-label="Close inbox"
					onClick={close}
				>
					<X size={16} aria-hidden />
				</button>
			</div>
			<label className="inbox-find">
				<Search size={16} aria-hidden />
				<input
					type="search"
					aria-label="Search inbox"
					placeholder="Search"
					value={search}
					onChange={event => setSearch(event.target.value)}
				/>
			</label>
			<button
				type="button"
				className="inbox-history"
				onClick={() => launch(onHistory)}
			>
				<History size={16} aria-hidden />
				Activity history
			</button>
			<div className="inbox-heading">
				Threads
				<SidebarMenu
					className="inbox-filter"
					label="Filter inbox"
					description={view}
					trigger={
						<>
							{view}
							<Funnel size={14} aria-hidden />
						</>
					}
				>
					{views.map(item => (
						<button
							type="button"
							key={item}
							aria-pressed={view === item}
							onClick={() => setView(item)}
						>
							{item}
							{view === item && <Check size={14} aria-hidden />}
						</button>
					))}
				</SidebarMenu>
			</div>
			<div className="inbox-rows">
				{waiting.length > 0 && (
					<section className="inbox-waiting" aria-label="Needs you">
						<h3>
							<ShieldQuestion size={16} aria-hidden />
							Needs you<span>{waiting.length}</span>
						</h3>
						{waiting.map(chat)}
					</section>
				)}
				{view === 'By project'
					? Array.from(groups, ([id, group]) => (
							<div key={id}>
								<h3>{sidebar.names.get(id)}</h3>
								{group.map(chat)}
							</div>
						))
					: rows.map(chat)}
				{!rows.length && (
					<div className="inbox-empty">
						{query
							? 'No matching chats'
							: view === 'Unread'
								? 'No unread chats'
								: 'No recent chats'}
						{(query || view === 'Unread') && (
							<button
								type="button"
								onClick={() => {
									setView('Recent');
									setSearch('');
								}}
							>
								Show all chats
							</button>
						)}
					</div>
				)}
			</div>
		</section>
	);
	return drawer ? (
		<dialog
			ref={dialog}
			aria-label="Inbox"
			className="inbox-drawer"
			onCancel={close}
		>
			{panel}
		</dialog>
	) : (
		panel
	);
}
