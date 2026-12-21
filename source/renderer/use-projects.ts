import {useCallback, useEffect, useRef, useState} from 'react';
import {
	readRecentProjects,
	restoredProject,
	subscribeProjectRefresh,
} from '@/renderer/project-refresh';
import {sanitiseStandaloneReason} from '@/renderer/recovery-tools';
import type {ProjectFeedback} from '@/renderer/trust-feedback';
import type {IpcResult, ProjectChoiceResult, ProjectInfo} from '@/shared/ipc';

export function useProjectIds(key: string) {
	const [ids, setIds] = useState<string[]>(() => {
		try {
			const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
			if (Array.isArray(saved))
				return saved.filter(id => typeof id === 'string');
		} catch {}
		return [];
	});
	const update = (id: string, include: boolean) => {
		if (ids.includes(id) === include) return;
		const next = include ? [...ids, id] : ids.filter(value => value !== id);
		setIds(next);
		try {
			localStorage.setItem(key, JSON.stringify(next));
		} catch {}
	};
	return {ids, update};
}

export function useProjects(
	onOpened?: () => void,
	confirmSwitch?: (projectId: string, relocate?: boolean) => boolean,
) {
	const hidden = useProjectIds('hidden-projects');
	const [projects, setProjects] = useState<ProjectInfo[]>([]);
	const [standalone, setStandalone] = useState<ProjectInfo | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [loadFailed, setLoadFailed] = useState(false);
	const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
	const [feedback, setFeedback] = useState<ProjectFeedback | null>(null);
	const [pending, setPending] = useState(false);
	const waiting = useRef(false);
	const mounted = useRef(true);
	const refreshSequence = useRef(0);
	const restorePending = useRef(true);
	const restore = useRef<(projectId: string) => void>(() => undefined);
	const report = useCallback((value: ProjectFeedback) => {
		if (mounted.current) setFeedback(value);
	}, []);
	const refresh = useCallback(async () => {
		const sequence = ++refreshSequence.current;
		await readRecentProjects(window.desktop, {
			current: () => mounted.current && sequence === refreshSequence.current,
			projects: setProjects,
			activeProject: setActiveProjectId,
			standalone: setStandalone,
			failed: message => {
				if (restorePending.current) setLoadFailed(true);
				report({status: 'failed', message});
			},
			loaded: (list, activeId, standaloneProject) => {
				if (!restorePending.current) return;
				restorePending.current = false;
				setLoaded(true);
				setLoadFailed(false);
				const id = restoredProject(list, activeId, standaloneProject);
				if (id) restore.current(id);
			},
		});
	}, [report]);
	useEffect(() => {
		mounted.current = true;
		const unsubscribe = subscribeProjectRefresh(window.desktop, refresh);
		void refresh();
		return () => {
			mounted.current = false;
			unsubscribe();
		};
	}, [refresh]);

	const open = async (
		projectId: string,
		quiet = false,
		after?: () => void,
		standaloneRoot?: string | null,
	) => {
		if (!quiet && confirmSwitch && !confirmSwitch(projectId, false)) return;
		const result = await window.desktop.openProject({projectId});
		if (quiet && !(result.ok && result.value.status === 'opened')) return;
		const hiddenRoot =
			standaloneRoot ??
			(projectId === standalone?.id ? standalone.canonicalRoot : null);
		const isStandaloneTarget = hiddenRoot !== null;
		if (!result.ok)
			report({
				status: 'failed',
				message: sanitiseStandaloneReason(
					result.error.message,
					isStandaloneTarget,
					hiddenRoot,
				),
			});
		else if (result.value.status === 'opened') {
			if (mounted.current) {
				if (!quiet) hidden.update(projectId, false);
				if (result.value.project.scope === 'standalone')
					setStandalone(result.value.project);
				setActiveProjectId(result.value.project.id);
				onOpened?.();
				after?.();
			}
			if (!(quiet && result.value.project.scope === 'standalone')) {
				report({
					status: 'ready',
					message:
						result.value.project.scope === 'standalone'
							? 'standalone threads ready'
							: `project ready: ${result.value.project.displayName}`,
				});
			}
		} else if (result.value.status === 'untrusted') {
			report({
				status: 'untrusted',
				message: `not opened. ${sanitiseStandaloneReason(
					result.value.message,
					isStandaloneTarget,
					hiddenRoot,
				)}`,
			});
		} else report({status: 'cancelled', message: 'project opening cancelled'});
	};
	const selected = async (result: IpcResult<ProjectChoiceResult>) => {
		if (!result.ok) report({status: 'failed', message: result.error.message});
		else if (result.value.status === 'selected')
			await open(result.value.project.id);
		else report({status: 'cancelled', message: 'no folder selected'});
	};
	const run = async (work: () => Promise<void>) => {
		if (waiting.current) return;
		waiting.current = true;
		setPending(true);
		setFeedback(null);
		try {
			await work();
		} catch {
			report({
				status: 'failed',
				message: 'the project request could not finish',
			});
		} finally {
			await refresh();
			waiting.current = false;
			if (mounted.current) setPending(false);
		}
	};
	restore.current = id => {
		void run(() => open(id, true));
	};
	return {
		hidden: hidden.ids,
		hide: (id: string) => hidden.update(id, true),
		projects,
		standalone,
		loaded,
		loadFailed,
		activeProjectId,
		pending,
		feedback,
		refresh,
		clearFeedback: () => {
			if (mounted.current) setFeedback(null);
		},
		onAdd: () => {
			void run(async () => selected(await window.desktop.addProject({})));
		},
		onOpen: (id: string, after?: () => void) => {
			void run(() => open(id, false, after));
		},
		onArriveStandalone: () => {
			if (!standalone) return;
			void run(() => open(standalone.id, true));
		},
		onStandalone: (after?: (projectId: string) => void) => {
			void run(async () => {
				const known = standalone?.id;
				const result = known
					? null
					: await window.desktop.getStandaloneProject({});
				if (result && !result.ok) {
					report({status: 'failed', message: result.error.message});
					return;
				}
				const id = known ?? result?.value.id;
				const root = result?.ok
					? result.value.canonicalRoot
					: standalone?.canonicalRoot;
				if (id) await open(id, false, () => after?.(id), root ?? null);
			});
		},
		onLocate: (id: string) => {
			if (waiting.current) return;
			if (confirmSwitch && !confirmSwitch(id, true)) return;
			void run(async () =>
				selected(await window.desktop.locateProject({projectId: id})),
			);
		},
	};
}
