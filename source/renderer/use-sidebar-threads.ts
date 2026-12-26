import {
	useCallback,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from 'react';
import {
	type AutoRule,
	autoCandidates,
	organiseThread,
	readOrganisation,
	reconcileMarks,
	recordThreadState,
	type SidebarMark,
	type SidebarRow,
} from '@/renderer/sidebar-organisation';
import type {ProjectInfo, ThreadInfo} from '@/shared/ipc';
import {type RetentionWarnings, warningWindow} from '@/shared/retention';

const storageKey = 'workspace.sidebar.organisation';

function useThreadLists(
	projects: ProjectInfo[],
	selected: string | null,
	onThread: (thread: ThreadInfo) => void,
) {
	const [lists, setLists] = useState(new Map<string, ThreadInfo[]>());
	const ids = JSON.stringify(projects.map(project => project.id).sort());
	const previous = useRef<{projectId: string; selected: string} | null>(null);
	const refresh = useRef<(id: string) => void>(() => {});
	useEffect(() => {
		const requests = new Map<string, number>();
		const load = async (projectId: string) => {
			const request = (requests.get(projectId) ?? 0) + 1;
			requests.set(projectId, request);
			const result = await window.desktop.listThreads({
				projectId,
				archiveState: 'active',
			});
			if (requests.get(projectId) !== request) return;
			if (request === 1 && result.ok)
				for (const thread of result.value)
					if (
						thread.runState === 'running' ||
						thread.runState === 'waiting-approval'
					)
						onThread(thread);
			setLists(current =>
				new Map(current).set(projectId, result.ok ? result.value : []),
			);
		};
		refresh.current = load;
		for (const id of JSON.parse(ids) as string[]) void load(id);
		const unsubscribe = window.desktop.onProjectEvent(event => {
			if (event.type === 'thread' && requests.has(event.projectId))
				onThread(event.thread);
			if (
				requests.has(event.projectId) &&
				(event.type === 'thread' || event.type === 'thread-removed')
			)
				void load(event.projectId);
		});
		return () => {
			requests.clear();
			unsubscribe();
		};
	}, [ids, onThread]);
	const current = projects.find(project =>
		lists.get(project.id)?.some(row => row.id === selected),
	)?.id;
	useEffect(() => {
		if (previous.current && previous.current.selected !== selected)
			refresh.current(previous.current.projectId);
		previous.current =
			current && selected ? {projectId: current, selected} : null;
	}, [current, selected]);
	return lists;
}

export function useSidebarThreads({
	projects,
	hidden,
	selected,
	hasDraft,
	retention,
	ready,
}: {
	projects: ProjectInfo[];
	hidden: string[];
	selected: string | null;
	hasDraft(thread: ThreadInfo): boolean;
	retention: RetentionWarnings | null;
	ready: boolean;
}) {
	const [state, setState] = useState(() => {
		try {
			return readOrganisation(localStorage.getItem(storageKey));
		} catch {
			return readOrganisation(null);
		}
	});
	const trackTurn = useCallback(
		(thread: ThreadInfo) =>
			setState(current => recordThreadState(current, thread)),
		[],
	);
	const lists = useThreadLists(projects, selected, trackTurn);
	const [now, setNow] = useState(Date.now);
	const [undo, setUndo] = useState<SidebarRow[]>([]);
	const [sideChats, setSideChats] = useState<ReadonlySet<string>>(new Set());
	const registerSideChat = useCallback((id: string) => {
		setSideChats(current => new Set(current).add(id));
		return () =>
			setSideChats(current => {
				const next = new Set(current);
				next.delete(id);
				return next;
			});
	}, []);
	const [temporary, setTemporary] = useState(false);
	useEffect(() => {
		try {
			localStorage.setItem(storageKey, JSON.stringify(state));
			setTemporary(false);
		} catch {
			setTemporary(true);
		}
	}, [state]);
	const visible = useMemo(
		() => projects.filter(p => !hidden.includes(p.id)),
		[projects, hidden],
	);
	const risks = new Set(retention?.threads.map(row => row.threadId));
	const riskBefore =
		retention && retention.total > retention.threads.length
			? now -
				(retention.retentionDays - warningWindow(retention.retentionDays)) *
					86_400_000
			: 0;
	const rows = visible
		.flatMap(project =>
			(lists.get(project.id) ?? [])
				.filter(t => t.projectId === project.id && t.archiveState === 'active')
				.map(thread =>
					organiseThread(
						thread,
						state.marks[thread.id] ?? {},
						now,
						thread.id === selected,
						hasDraft(thread),
						sideChats.has(thread.id) ||
							risks.has(thread.id) ||
							project.availability !== 'available' ||
							!retention ||
							(!!thread.nanocoderSessionId &&
								Date.parse(thread.lastActivityAt) <= riskBefore),
					),
				),
		)
		.sort((a, b) =>
			b.thread.lastActivityAt.localeCompare(a.thread.lastActivityAt),
		);
	const update = (id: string, patch: SidebarMark) => {
		setState(prev => ({
			...prev,
			marks: {...prev.marks, [id]: {...prev.marks[id], ...patch}},
		}));
	};
	useEffect(() => {
		setState(prev => reconcileMarks(prev, lists, selected, now));
	}, [now, selected, lists]);
	const loaded =
		visible.length > 0 && visible.every(project => lists.has(project.id));
	const available = loaded && ready && !!selected && !!retention;
	const preview = (rule: AutoRule) =>
		available ? autoCandidates(rows, rule, now) : [];
	const move = (items: SidebarRow[], until?: number) => {
		if (!items.length) return;
		setState(prev => {
			const marks = {...prev.marks};
			for (const {thread} of items)
				marks[thread.id] = {
					...marks[thread.id],
					quiet: {activity: thread.lastActivityAt, until},
				};
			return {...prev, marks};
		});
		setUndo(items);
	};
	const sweep = useEffectEvent(() => {
		if (available && !document.querySelector('dialog:modal'))
			move(autoCandidates(rows, state.rule, Date.now()));
	});
	useEffect(() => {
		const tick = () => setNow(Date.now());
		const refreshClock = window.setInterval(tick, 60_000);
		const interval = window.setInterval(sweep, 3_600_000);
		const resume = () => {
			tick();
			sweep();
		};
		window.addEventListener('focus', resume);
		return () => {
			window.clearInterval(interval);
			window.clearInterval(refreshClock);
			window.removeEventListener('focus', resume);
		};
	}, []);
	const started = useRef(false);
	useEffect(() => {
		if (!started.current && available) {
			started.current = true;
			sweep();
		}
	}, [available]);
	const reopen = (items: SidebarRow[]) => {
		setState(prev => {
			const marks = {...prev.marks};
			for (const {thread} of items)
				marks[thread.id] = {
					...marks[thread.id],
					quiet: undefined,
					resumed: Date.now(),
				};
			return {...prev, marks};
		});
		setUndo([]);
	};
	return {
		rows,
		registerSideChat,
		projects: visible,
		now: new Date(now),
		available,
		temporary,
		byId: new Map(rows.map(row => [row.thread.id, row])),
		names: new Map(visible.map(project => [project.id, project.displayName])),
		rule: state.rule,
		preview,
		move,
		reopen,
		update,
		undo: undo.filter(item => state.marks[item.thread.id]?.quiet),
		dismiss: () => setUndo([]),
		save: (rule: AutoRule) => setState(prev => ({...prev, rule})),
	};
}

export type SidebarThreads = ReturnType<typeof useSidebarThreads>;
