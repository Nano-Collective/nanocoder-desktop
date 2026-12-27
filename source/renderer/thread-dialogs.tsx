import {AlarmClock, CircleCheck} from 'lucide-react';
import * as React from 'react';
import {DialogShell} from '@/renderer/dialog-shell';
import {Icon} from '@/renderer/icons';
import type {DialogApi, ThreadDialog} from '@/renderer/overlay-model';
import type {SidebarRow} from '@/renderer/sidebar-organisation';
import {threadMenuReasons} from '@/renderer/thread-actions';
import {Button} from '@/renderer/ui';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';
import type {ThreadInfo} from '@/shared/ipc';

export interface ThreadDialogActions {
	rename(threadId: string, title: string): Promise<boolean>;
	archive(threadId: string, archived: boolean): Promise<boolean>;
	remove(threadId: string): Promise<boolean>;
	deleteHistory(threadId: string): Promise<boolean>;
}

export interface ThreadDialogData {
	threads: readonly ThreadInfo[];
	sidebar?: Pick<SidebarThreads, 'byId' | 'reopen' | 'move' | 'update'>;
	projectName: string;
	pending: boolean;
	projectBusy: boolean;
	renameDisabledReason?: string;
	deleteHistoryDisabledReason?: string;
	actions: ThreadDialogActions;
}

interface BodyProps {
	thread: ThreadInfo;
	data: ThreadDialogData;
	api: DialogApi;
}

function reasonsFor(thread: ThreadInfo, data: ThreadDialogData) {
	return threadMenuReasons(thread, {
		pending: data.pending,
		projectBusy: data.projectBusy,
		renameDisabledReason: data.renameDisabledReason,
		deleteHistoryDisabledReason: data.deleteHistoryDisabledReason,
	});
}

function OrganiseThread({
	item,
	sidebar,
	close,
}: {
	item: SidebarRow;
	sidebar: NonNullable<ThreadDialogData['sidebar']>;
	close(): void;
}) {
	const {thread, mark, quiet, canSettle} = item;
	const tomorrow = () => {
		const date = new Date();
		date.setDate(date.getDate() + 1);
		return date.setHours(9, 0, 0, 0);
	};
	const action = (run: () => void) => () => {
		close();
		run();
	};
	return (
		<div className="thread-menu-organisation">
			{quiet ? (
				<Button
					className="thread-menu-item"
					onClick={action(() => sidebar.reopen([item]))}
				>
					<Icon name="back" />
					{quiet.until ? 'Wake now' : 'Reopen'}
				</Button>
			) : (
				<>
					<Button
						className="thread-menu-item"
						onClick={action(() =>
							sidebar.update(thread.id, {pinned: !mark.pinned}),
						)}
					>
						<Icon name={mark.pinned ? 'unpin' : 'pin'} />
						{mark.pinned ? 'Unpin thread' : 'Pin thread'}
					</Button>
					<Button
						className="thread-menu-item"
						disabled={!canSettle}
						onClick={action(() => sidebar.move([item], tomorrow()))}
					>
						<AlarmClock size={15} aria-hidden />
						Snooze until tomorrow
					</Button>
					<Button
						className="thread-menu-item"
						disabled={!canSettle}
						onClick={action(() => sidebar.move([item]))}
					>
						<CircleCheck size={15} aria-hidden />
						Settle
					</Button>
					<Button
						className="thread-menu-item"
						onClick={action(() =>
							sidebar.update(thread.id, {never: !mark.never}),
						)}
					>
						<Icon name="mode" />
						{mark.never ? 'Use Auto-settle rule' : 'Never auto-settle'}
					</Button>
				</>
			)}
		</div>
	);
}

function ThreadMenuDialog({
	thread,
	data,
	api,
	managed,
	item,
}: BodyProps & {managed: boolean; item?: SidebarRow}) {
	const reasons = reasonsFor(thread, data);
	const reasonId = React.useId();
	const menu = React.useRef<HTMLDivElement>(null);
	const focusedCommand = React.useRef<HTMLButtonElement>(null);
	React.useLayoutEffect(() => {
		const previous = focusedCommand.current;
		if (!previous || (previous.isConnected && !previous.disabled)) return;
		const active = document.activeElement;
		if (
			active === previous ||
			active === document.body ||
			active === menu.current?.closest('dialog')
		)
			menu.current
				?.querySelector<HTMLButtonElement>('button:not(:disabled)')
				?.focus();
	});
	const commands = managed
		? ([
				{
					label: 'rename…',
					icon: 'rename',
					reason: reasons.rename,
					run: () => api.open({kind: 'rename', threadId: thread.id}),
				},
				{
					label: 'archive thread…',
					icon: 'archive',
					reason: reasons.archive,
					run: () => api.open({kind: 'archive', threadId: thread.id}),
				},
				{
					label: 'remove from desktop…',
					icon: 'remove',
					reason: reasons.remove,
					run: () => api.open({kind: 'remove', threadId: thread.id}),
				},
				{
					label: 'delete Nanocoder history…',
					icon: 'delete',
					reason: reasons.deleteHistory,
					run: () => {
						api.close();
						void data.actions.deleteHistory(thread.id);
					},
				},
			] as const)
		: [];
	const first = commands.find(command => !command.reason);
	return (
		<div
			ref={menu}
			className="dialog-shell dialog-shell--thread-menu"
			onFocusCapture={event => {
				if (event.target instanceof HTMLButtonElement)
					focusedCommand.current = event.target;
			}}
			role="group"
			aria-label={`thread actions for ${thread.title}`}
			onKeyDown={event => {
				if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key))
					return;
				const items = Array.from(
					event.currentTarget.querySelectorAll<HTMLButtonElement>(
						'button:not(:disabled)',
					),
				);
				const index = items.findIndex(item => item === document.activeElement);
				if (index < 0) return;
				event.preventDefault();
				const offset = event.key === 'ArrowDown' ? 1 : -1;
				const next =
					event.key === 'Home'
						? 0
						: event.key === 'End'
							? items.length - 1
							: (index + offset + items.length) % items.length;
				items[next]?.focus();
			}}
		>
			{item && data.sidebar && (
				<OrganiseThread item={item} sidebar={data.sidebar} close={api.close} />
			)}
			{commands.map(command => {
				const note = !reasons.shared && command.reason;
				const description = reasons.shared
					? reasonId
					: `${reasonId}-${command.icon}`;
				return (
					<div className="thread-menu-row" key={command.icon}>
						<Button
							className={
								command.icon === 'delete'
									? 'thread-menu-item thread-menu-item--danger'
									: 'thread-menu-item'
							}
							data-autofocus={!item && command === first ? true : undefined}
							aria-describedby={command.reason ? description : undefined}
							disabled={!!command.reason}
							onClick={command.run}
						>
							<Icon name={command.icon} /> <span>{command.label}</span>
						</Button>
						{note && (
							<p className="thread-menu-reason" id={description}>
								{note}
							</p>
						)}
					</div>
				);
			})}
			{managed && reasons.shared && (
				<div className="thread-menu-status">
					<p id={reasonId} role="status">
						{reasons.shared}
					</p>
					<Button data-autofocus onClick={api.close}>
						close
					</Button>
				</div>
			)}
		</div>
	);
}

function RenameDialog({thread, data, api}: BodyProps) {
	const [title, setTitle] = React.useState(thread.title);
	const [saved, setSaved] = React.useState(false);
	const reason = reasonsFor(thread, data).rename;
	const canSave = !reason && !data.pending && title.trim() !== '';
	// Close after the rail re-enables its actions, so focus can return to the opener.
	React.useEffect(() => {
		if (saved && !data.pending) api.close();
	}, [saved, data.pending, api]);
	return (
		<form
			className="dialog-form"
			onSubmit={event => {
				event.preventDefault();
				if (!canSave) return;
				void data.actions.rename(thread.id, title).then(setSaved);
			}}
		>
			<DialogShell
				className="dialog-shell--rename"
				title="rename thread"
				closeLabel="close rename thread"
				onClose={api.close}
				footer={
					<>
						<Button className="dialog-quiet" onClick={api.close}>
							cancel
						</Button>
						<Button type="submit" disabled={!canSave}>
							save title
						</Button>
					</>
				}
			>
				<label className="dialog-field">
					thread title
					<input
						data-autofocus
						value={title}
						onFocus={event => event.currentTarget.select()}
						maxLength={200}
						onChange={event => setTitle(event.target.value)}
					/>
				</label>
				<p className="dialog-note">
					Desktop keeps your title when Nanocoder suggests another.
				</p>
				{reason && (
					<p className="dialog-reason" role="status">
						{reason}
					</p>
				)}
			</DialogShell>
		</form>
	);
}

function ArchiveDialog({thread, data, api}: BodyProps) {
	const reason = reasonsFor(thread, data).archive;
	const confirm = () => {
		if (reason) return;
		void data.actions.archive(thread.id, true).then(done => {
			if (done) api.close();
		});
	};
	return (
		<DialogShell
			className="dialog-shell--confirm"
			title="archive this thread?"
			closeLabel="close archive confirmation"
			onClose={api.close}
			footer={
				<>
					<Button className="dialog-quiet" data-autofocus onClick={api.close}>
						cancel
					</Button>
					<Button disabled={!!reason} onClick={confirm}>
						archive thread
					</Button>
				</>
			}
		>
			<p className="dialog-note">
				Move <strong>{thread.title}</strong> to archived threads in{' '}
				{data.projectName}. You can unarchive it any time. Nanocoder keeps its
				history.
			</p>
			{reason && (
				<p className="dialog-reason" role="status">
					{reason}
				</p>
			)}
		</DialogShell>
	);
}

function RemoveDialog({thread, data, api}: BodyProps) {
	const reason = reasonsFor(thread, data).remove;
	const confirm = () => {
		if (reason) return;
		void data.actions.remove(thread.id).then(done => {
			if (done) api.close();
		});
	};
	return (
		<DialogShell
			className="dialog-shell--confirm"
			title="remove this thread from desktop?"
			closeLabel="close remove confirmation"
			onClose={api.close}
			footer={
				<>
					<Button className="dialog-quiet" data-autofocus onClick={api.close}>
						cancel
					</Button>
					<Button disabled={!!reason} onClick={confirm}>
						remove from desktop
					</Button>
				</>
			}
		>
			<p className="dialog-note">
				Remove <strong>{thread.title}</strong> from {data.projectName} in
				Desktop. Its saved chat history stays in Nanocoder.
			</p>
			{reason && (
				<p className="dialog-reason" role="status">
					{reason}
				</p>
			)}
		</DialogShell>
	);
}

export function ThreadDialogs({
	request,
	data,
	api,
}: {
	request: ThreadDialog;
	data: ThreadDialogData;
	api: DialogApi;
}): React.ReactElement | null {
	const {close} = api;
	const managed = data.threads.find(row => row.id === request.threadId);
	const row =
		request.kind === 'thread-menu'
			? data.sidebar?.byId.get(request.threadId)
			: undefined;
	const item =
		managed?.runState === 'waiting-approval' ||
		row?.thread.runState === 'waiting-approval'
			? undefined
			: row;
	const thread = managed ?? item?.thread;
	React.useEffect(() => {
		if (!thread) close();
	}, [thread, close]);
	if (!thread) return null;
	switch (request.kind) {
		case 'thread-menu':
			return (
				<ThreadMenuDialog
					key={thread.id}
					managed={!!managed}
					item={item}
					thread={thread}
					data={data}
					api={api}
				/>
			);
		case 'rename':
			return (
				<RenameDialog key={thread.id} thread={thread} data={data} api={api} />
			);
		case 'archive':
			return (
				<ArchiveDialog key={thread.id} thread={thread} data={data} api={api} />
			);
		case 'remove':
			return (
				<RemoveDialog key={thread.id} thread={thread} data={data} api={api} />
			);
	}
}
