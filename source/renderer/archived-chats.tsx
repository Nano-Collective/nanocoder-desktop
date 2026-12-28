import {ArchiveRestore} from 'lucide-react';
import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {
	type ArchivedState,
	archivedRows,
	createArchivedChats,
} from '@/renderer/archived-chats-controller';
import {Dropdown} from '@/renderer/dropdown';
import {Icon} from '@/renderer/icons';
import {ProjectIcon} from '@/renderer/project-icons';
import {shortRoot} from '@/renderer/recency';
import {Button, Loading, LoadingMark} from '@/renderer/ui';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';

const date = new Intl.DateTimeFormat(undefined, {
	month: 'short',
	day: 'numeric',
});

function useArchivedChats(projects: readonly ProjectInfo[]) {
	const ids = JSON.stringify(projects.map(project => project.id).sort());
	const [state, setState] = useState<ArchivedState>({lists: new Map()});
	const controller = useRef<ReturnType<typeof createArchivedChats> | null>(
		null,
	);
	useEffect(() => {
		const current = createArchivedChats({
			bridge: window.desktop,
			projectIds: JSON.parse(ids),
			onChange: setState,
		});
		controller.current = current;
		setState({lists: new Map()});
		void current.load();
		return () => {
			current.dispose();
			controller.current = null;
		};
	}, [ids]);
	return {...state, controller};
}

function ArchivedChatRow({
	thread,
	project,
	pending,
	failed,
	onRestore,
}: Pick<ArchivedState, 'pending' | 'failed'> & {
	thread: ThreadInfo;
	project: ProjectInfo;
	onRestore(): void;
}) {
	const details = useId();
	const restoring = pending === thread;
	const error = failed === thread;
	const label = restoring ? 'Restoring…' : error ? 'Retry' : 'Restore';
	const activity = Date.parse(thread.lastActivityAt);
	return (
		<li>
			<div className="archived-row">
				<ProjectIcon project={project} />
				<div className="archived-details">
					<strong title={thread.title}>{thread.title}</strong>
					<small id={details}>
						<bdi
							title={
								project.scope === 'project'
									? shortRoot(project.canonicalRoot)
									: undefined
							}
						>
							{project.displayName}
						</bdi>{' '}
						·{' '}
						{Number.isFinite(activity) ? (
							<time
								dateTime={thread.lastActivityAt}
								title={new Date(activity).toLocaleString()}
							>
								{date.format(activity)}
							</time>
						) : (
							'Date unknown'
						)}
					</small>
				</div>
				<Button
					className="archived-restore"
					aria-label={`${label} ${thread.title}`}
					aria-describedby={details}
					disabled={!!pending}
					onClick={onRestore}
				>
					{restoring ? (
						<LoadingMark />
					) : (
						<ArchiveRestore size={15} strokeWidth={1.75} aria-hidden="true" />
					)}
					{label}
				</Button>
			</div>
			{error && (
				<p role="alert">
					Couldn’t restore this chat. It’s still archived. Try again.
				</p>
			)}
		</li>
	);
}

export function ArchivedChats({
	projects,
	activeProjectId,
}: {
	projects: readonly ProjectInfo[];
	activeProjectId?: string | null;
}) {
	const {lists, pending, failed, controller} = useArchivedChats(projects);
	const [query, setQuery] = useState('');
	const [filter, setFilter] = useState('');
	const [restored, setRestored] = useState<ThreadInfo | null>(null);
	const scope = projects.find(project => project.id === filter);
	const {count, rows} = archivedRows(projects, lists, query, scope?.id ?? '');
	const loading = projects.some(project => !lists.has(project.id));
	const unavailable = projects.filter(
		project => lists.get(project.id) === null,
	);
	const destination = projects.find(
		project => project.id === restored?.projectId,
	);
	const search = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLOListElement>(null);
	const focusIndex = useRef<number | null>(null);
	useLayoutEffect(() => {
		if (pending || focusIndex.current === null) return;
		const index = focusIndex.current;
		focusIndex.current = null;
		if (document.activeElement !== document.body) return;
		const buttons = list.current?.querySelectorAll('button');
		(buttons?.[Math.min(index, buttons.length - 1)] ?? search.current)?.focus();
	});
	useEffect(() => {
		if (!restored) return;
		const timer = window.setTimeout(() => setRestored(null), 5000);
		return () => window.clearTimeout(timer);
	}, [restored]);
	const restore = async (thread: ThreadInfo, index: number) => {
		focusIndex.current = index;
		setRestored(null);
		const success = await controller.current?.restore(thread);
		if (success && thread.projectId !== activeProjectId) setRestored(thread);
	};

	return (
		<section
			className="settings-preference archived-chats"
			aria-label="Archived chats"
		>
			<div className="archived-heading">
				<Icon name="archive" size={17} />
				<h4>Archived chats</h4>
				{!loading && !unavailable.length && (
					<span className="archived-count">{count}</span>
				)}
				{destination && (
					<span className="archived-confirmation" role="status">
						<Icon name="check" /> Restored to {destination.displayName}
					</span>
				)}
			</div>
			<p className="settings-note">
				Restore a chat to put it back in its original project.
			</p>
			<div className="archived-tools">
				<div className="archived-search">
					<Icon name="search" />
					<input
						ref={search}
						className="settings-input"
						type="search"
						aria-label="Search archived chats"
						placeholder="Search archived chats"
						value={query}
						onChange={event => setQuery(event.target.value)}
						onKeyDown={event => {
							if (event.key === 'Escape' && query) {
								event.preventDefault();
								event.stopPropagation();
								setQuery('');
							}
						}}
					/>
				</div>
				<Dropdown
					aria-label="Filter archived chats by project"
					align="end"
					prefix={<Icon name="folder" />}
					value={scope?.id ?? ''}
					valueTitle={scope?.displayName}
					options={[
						{value: '', label: 'All projects'},
						...projects.map(project => ({
							value: project.id,
							label: project.displayName,
						})),
					]}
					onChange={setFilter}
				/>
			</div>
			{loading && (
				<Loading className="settings-note">Loading archived chats…</Loading>
			)}
			{unavailable.length > 0 && (
				<div role="alert" className="settings-alert settings-row">
					Couldn’t load archived chats for{' '}
					{unavailable.map(project => project.displayName).join(', ')}.
					<Button
						onClick={() => {
							search.current?.focus();
							void controller.current?.load();
						}}
					>
						Retry
					</Button>
				</div>
			)}
			{rows.length > 0 ? (
				<ol ref={list} aria-label="Archived chats" className="archived-list">
					{rows.map(({thread, project}, index) => (
						<ArchivedChatRow
							key={thread.id}
							thread={thread}
							project={project}
							pending={pending}
							failed={failed}
							onRestore={() => void restore(thread, index)}
						/>
					))}
				</ol>
			) : (
				!loading &&
				!unavailable.length && (
					<div className="archived-empty">
						<Icon name="archive" size={22} />
						<strong role="status">
							{count ? 'No matching archived chats' : 'No archived chats'}
						</strong>
						{count > 0 && (
							<Button
								onClick={() => {
									setQuery('');
									setFilter('');
									search.current?.focus();
								}}
							>
								Clear filters
							</Button>
						)}
					</div>
				)
			)}
		</section>
	);
}
