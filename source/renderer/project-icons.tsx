import {
	Check,
	ChevronDown,
	ChevronRight,
	MessagesSquare,
	Plus,
	RotateCcw,
	Search,
	X,
} from 'lucide-react';
import {pixelSprite} from 'palletface';
import * as React from 'react';
import {
	changeProjectIcon,
	defaultProjectIcon,
	type IconPreference,
	iconColours,
	iconGlyphs,
	projectLetters,
	readProjectIcons,
	symbols,
} from '@/renderer/project-icon-preferences';
import type {ProjectInfo} from '@/shared/ipc';

type Icons = ReadonlyMap<string, IconPreference>;
const storageKey = 'workspace.sidebar.projectIcons';
const IconContext = React.createContext<{
	icons: Icons;
	save: (icons: Icons) => boolean;
}>({
	icons: new Map(),
	save: () => false,
});

export function ProjectIconProvider({children}: {children: React.ReactNode}) {
	const [icons, setIcons] = React.useState<Icons>(() => {
		try {
			return readProjectIcons(localStorage.getItem(storageKey));
		} catch {
			return new Map();
		}
	});
	const value = React.useMemo(
		() => ({
			icons,
			save(next: Icons) {
				setIcons(next);
				try {
					localStorage.setItem(storageKey, JSON.stringify([...next]));
					return true;
				} catch {
					return false;
				}
			},
		}),
		[icons],
	);
	return <IconContext value={value}>{children}</IconContext>;
}

const Sprite = React.memo(function Sprite({id}: {id: string}) {
	const src = `data:image/svg+xml,${encodeURIComponent(pixelSprite('NanoCoder:' + id, 96))}`;
	return <img alt="" src={src} draggable={false} />;
});

function Mark({
	project,
	icon,
	large,
	compact,
}: {
	project: ProjectInfo;
	icon: IconPreference;
	large?: boolean;
	compact?: boolean;
}) {
	const standalone = project.scope === 'standalone';
	const kind = standalone ? 'icon' : icon.kind;
	const Glyph = standalone ? MessagesSquare : symbols[icon.glyph];
	return (
		<span
			className="project-icon"
			aria-hidden="true"
			data-kind={kind}
			data-large={large}
			data-compact={compact}
			data-icon-colour={standalone ? 'Grey' : icon.colour}
			data-glyph={
				kind === 'icon'
					? standalone
						? 'MessagesSquare'
						: icon.glyph
					: undefined
			}
		>
			{kind === 'sprite' ? (
				<Sprite id={project.id} />
			) : kind === 'letters' ? (
				projectLetters(project.displayName)
			) : (
				<Glyph size={large ? 20 : 16} />
			)}
		</span>
	);
}

export function ProjectIcon({
	project,
	compact,
}: {
	project: ProjectInfo;
	compact?: boolean;
}) {
	const {icons} = React.useContext(IconContext);
	return (
		<Mark
			project={project}
			icon={icons.get(project.id) ?? defaultProjectIcon(project.id)}
			large={compact}
			compact={compact}
		/>
	);
}

function ProjectName({project}: {project: ProjectInfo}) {
	return (
		<span className="project-icon-name">
			<b>{project.displayName}</b>
			<small title={project.canonicalRoot}>{project.canonicalRoot}</small>
		</span>
	);
}

function moveChoice(event: React.KeyboardEvent<HTMLDivElement>) {
	const {key, currentTarget, target} = event;
	if (!(target instanceof HTMLButtonElement)) return;
	if (!key.startsWith('Arrow') && key !== 'Home' && key !== 'End') return;
	const buttons = [...currentTarget.querySelectorAll('button')];
	const index = buttons.indexOf(target);
	const columns =
		Number(
			getComputedStyle(currentTarget).getPropertyValue('--icon-columns'),
		) || 1;
	const step =
		key === 'ArrowUp' || key === 'ArrowDown'
			? Math.min(columns, buttons.length)
			: 1;
	const offset = key === 'ArrowUp' || key === 'ArrowLeft' ? -step : step;
	const next =
		key === 'Home'
			? 0
			: key === 'End'
				? buttons.length - 1
				: (index + offset + buttons.length) % buttons.length;
	event.preventDefault();
	buttons[next]?.focus();
	buttons[next]?.click();
}

function SymbolPicker({
	draft,
	choose,
	query,
	setQuery,
}: {
	draft: IconPreference;
	choose: (glyph: IconPreference['glyph']) => void;
	query: string;
	setQuery: (value: string) => void;
}) {
	const input = React.useRef<HTMLInputElement>(null);
	const needle = query.trim().toLowerCase();
	const available = iconGlyphs.filter(name =>
		name.toLowerCase().includes(needle),
	);
	const tabStop = available.includes(draft.glyph) ? draft.glyph : available[0];
	const clear = () => {
		setQuery('');
		input.current?.focus();
	};
	return (
		<>
			<div className="project-icon-search">
				<Search size={15} />
				<input
					ref={input}
					aria-label="Search icons"
					placeholder="Search icons"
					autoComplete="off"
					spellCheck={false}
					value={query}
					onChange={event => setQuery(event.currentTarget.value)}
				/>
				{query && (
					<button type="button" aria-label="Clear icon search" onClick={clear}>
						<X size={16} />
					</button>
				)}
			</div>
			{available.length ? (
				<div
					className="project-icon-grid"
					role="group"
					aria-label="Choose a symbol"
					data-icon-colour={draft.colour}
					onKeyDown={moveChoice}
				>
					{available.map(name => {
						const Glyph = symbols[name];
						return (
							<button
								key={name}
								type="button"
								aria-label={name}
								title={name}
								tabIndex={tabStop === name ? 0 : -1}
								aria-pressed={draft.glyph === name}
								onClick={() => choose(name)}
							>
								<Glyph size={18} />
							</button>
						);
					})}
				</div>
			) : (
				<p role="status">
					No matching icons.{' '}
					<button type="button" onClick={clear}>
						Clear search
					</button>
				</p>
			)}
		</>
	);
}

const styles = [
	['icon', 'Icon'],
	['sprite', 'Pixel sprite'],
	['letters', 'First two letters'],
] as const;

function ProjectIconEditor({
	project,
	initial,
	onCancel,
	onSave,
}: {
	project: ProjectInfo;
	initial: IconPreference;
	onCancel: () => void;
	onSave: (draft: IconPreference) => void;
}) {
	const [draft, setDraft] = React.useState(initial);
	const [query, setQuery] = React.useState('');
	const editor = React.useRef<HTMLElement>(null);
	React.useLayoutEffect(
		() =>
			editor.current
				?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
				?.focus(),
		[],
	);
	return (
		<section
			ref={editor}
			className="project-icon-editor"
			aria-label={project.displayName}
			onKeyDown={event => {
				if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
				event.preventDefault();
				event.stopPropagation();
				onCancel();
			}}
		>
			<div className="project-icon-heading">
				<Mark project={project} icon={draft} large />
				<ProjectName project={project} />
				<button
					type="button"
					onClick={() => {
						setDraft(defaultProjectIcon(project.id));
						setQuery('');
					}}
				>
					<RotateCcw size={14} /> Reset to default
				</button>
			</div>
			<h4>Project icon</h4>
			<div
				className="project-icon-styles"
				role="group"
				aria-label="Icon style"
				onKeyDown={moveChoice}
			>
				{styles.map(([kind, label]) => (
					<button
						key={kind}
						type="button"
						tabIndex={draft.kind === kind ? 0 : -1}
						aria-pressed={draft.kind === kind}
						onClick={() => {
							setDraft({...draft, kind});
							setQuery('');
						}}
					>
						<Mark project={project} icon={{...draft, kind}} />
						{label}
					</button>
				))}
			</div>
			{draft.kind === 'icon' ? (
				<SymbolPicker
					draft={draft}
					query={query}
					setQuery={setQuery}
					choose={glyph => setDraft({...draft, glyph})}
				/>
			) : (
				<div className="project-icon-preview">
					<div aria-hidden="true">
						<Mark project={project} icon={draft} />
						<b>{project.displayName}</b>
						<ChevronDown size={13} />
						<Plus size={16} />
					</div>
					<p>
						{draft.kind === 'letters'
							? `The first two letters of ${project.displayName}, in uppercase.`
							: `PalletFace generates the same sprite for ${project.displayName} each time, even offline.`}
					</p>
				</div>
			)}
			{draft.kind !== 'sprite' && (
				<div
					className="project-icon-swatches"
					role="group"
					aria-label="Icon colour"
					onKeyDown={moveChoice}
				>
					<b>Colour</b>
					{iconColours.map(colour => (
						<button
							key={colour}
							type="button"
							title={colour}
							aria-label={colour}
							data-icon-colour={colour}
							tabIndex={draft.colour === colour ? 0 : -1}
							aria-pressed={draft.colour === colour}
							onClick={() => setDraft({...draft, colour})}
						>
							<span>{draft.colour === colour && <Check size={13} />}</span>
						</button>
					))}
				</div>
			)}
			<div className="project-icon-actions">
				<button type="button" onClick={onCancel}>
					Cancel
				</button>
				<button type="button" onClick={() => onSave(draft)}>
					Save icon
				</button>
			</div>
		</section>
	);
}

export function ProjectIconSettings({
	projects,
	projectId,
	onSelect,
}: {
	projects: readonly ProjectInfo[];
	projectId?: string;
	onSelect(id?: string): void;
}) {
	const {icons, save} = React.useContext(IconContext);
	const folders = projects.filter(project => project.scope === 'project');
	const [lastId, setLastId] = React.useState(projectId);
	const current = folders.find(project => project.id === (projectId ?? lastId));
	const row = React.useRef<HTMLButtonElement>(null);
	const [undo, setUndo] = React.useState<{
		previous: Icons;
		persisted: boolean;
	} | null>(null);
	const [holding, setHolding] = React.useState(false);

	React.useLayoutEffect(() => {
		if (!projectId) row.current?.focus();
	}, [projectId]);
	React.useEffect(() => {
		if (!undo || holding) return;
		const timer = setTimeout(() => setUndo(null), 5000);
		return () => clearTimeout(timer);
	}, [undo, holding]);

	const back = () => onSelect();
	return (
		<div className="project-icon-settings">
			{projectId && current ? (
				<ProjectIconEditor
					project={current}
					initial={icons.get(current.id) ?? defaultProjectIcon(current.id)}
					onCancel={back}
					onSave={draft => {
						const persisted = save(changeProjectIcon(icons, current.id, draft));
						setUndo({previous: icons, persisted});
						back();
					}}
				/>
			) : folders.length ? (
				<>
					<p>
						Choose an icon for each project. Changes apply to that project only.
					</p>
					<div className="project-icon-list">
						{folders.map(project => (
							<button
								key={project.id}
								ref={project === current ? row : undefined}
								type="button"
								aria-label={`Choose icon for ${project.displayName}`}
								aria-description={project.canonicalRoot}
								onClick={() => {
									setUndo(null);
									setLastId(project.id);
									onSelect(project.id);
								}}
							>
								<Mark
									project={project}
									icon={icons.get(project.id) ?? defaultProjectIcon(project.id)}
									large
								/>
								<ProjectName project={project} />
								<span className="project-icon-change">
									Choose icon <ChevronRight size={14} />
								</span>
							</button>
						))}
					</div>
					{undo && current && (
						<div className="project-icon-notice" role="status">
							<span>
								{current.displayName} icon{' '}
								{undo.persisted ? 'saved' : 'changed in this window only'}
							</span>
							<button
								type="button"
								onFocus={() => setHolding(true)}
								onBlur={() => setHolding(false)}
								onClick={() => {
									save(undo.previous);
									row.current?.focus();
									setUndo(null);
								}}
							>
								Undo
							</button>
						</div>
					)}
				</>
			) : (
				<p>Open a project folder to choose its icon.</p>
			)}
		</div>
	);
}
