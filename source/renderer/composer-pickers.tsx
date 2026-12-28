import {Check, Search, Settings2, Star, X} from 'lucide-react';
import * as React from 'react';
import {Dropdown, nextIndex, typeAheadIndex} from '@/renderer/dropdown';
import type {ModelControl} from '@/renderer/model-controls';
import {
	filterModels,
	loadFavourites,
	toggleFavourite,
} from '@/renderer/model-favourites';
import {ProviderLogo} from '@/renderer/provider-logo';
import type {
	DefaultMode,
	NanocoderMode,
	ProjectConfigSelect,
} from '@/shared/ipc';

const modes = {
	normal: ['Normal', 'Ask before making changes.', 1],
	'auto-accept': [
		'Auto-accept',
		'Allow routine edits. Ask before risky actions.',
		2,
	],
	yolo: ['Yolo', 'Skip every tool prompt, including shell commands.', 3],
	plan: ['Plan', 'Explore and propose changes before editing.', 0],
	architect: ['Architect', 'May edit files before you review the result.', 2],
} satisfies Record<NanocoderMode, [string, string, number]>;

const modeGroups: {label: string; values: NanocoderMode[]}[] = [
	{label: 'Permissions', values: ['normal', 'auto-accept', 'yolo']},
	{label: 'Review modes', values: ['plan', 'architect']},
];
const modeOrder = modeGroups.flatMap(group => group.values);

function ModeIcon({mode}: {mode: NanocoderMode}) {
	const level = modes[mode][2];
	return (
		<svg
			className="mode-bars"
			data-mode={mode}
			width={17}
			height={17}
			viewBox="0 0 17 17"
			aria-hidden="true"
		>
			{[0, 1, 2].map(index => {
				const outline =
					mode === 'plan' || (mode === 'architect' && index === 2);
				return (
					<rect
						key={index}
						x={1 + index * 5.5}
						y="1.5"
						width="3.5"
						height="14"
						rx=".72"
						fill={
							outline
								? 'none'
								: index < level
									? 'currentColor'
									: 'var(--bar-dim)'
						}
						stroke={outline ? 'currentColor' : 'none'}
						strokeWidth="1.05"
					/>
				);
			})}
		</svg>
	);
}

interface PickerProps {
	label: string;
	noteId: string;
	disabled: boolean;
}

function Picker(
	props: PickerProps & {
		kind: 'model' | 'mode';
		value: string;
		title?: string;
		trigger: React.ReactNode;
		requested?: boolean;
		onClose?(): void;
		children(close: () => void): React.ReactNode;
	},
) {
	const id = React.useId();
	const trigger = React.useRef<HTMLButtonElement>(null);
	const panel = React.useRef<HTMLDivElement>(null);
	const [open, setOpen] = React.useState(false);
	const close = () => panel.current?.hidePopover();
	React.useLayoutEffect(() => {
		if (props.disabled) panel.current?.hidePopover();
		else if (props.requested) panel.current?.showPopover();
	}, [props.requested, props.disabled]);
	React.useLayoutEffect(() => {
		if (!open) return;
		panel.current
			?.querySelector<HTMLElement>('[data-initial]')
			?.focus({preventScroll: true});
	}, [open]);
	return (
		<div
			className={`dropdown composer-pill composer-${props.kind}`}
			data-open={open || undefined}
		>
			<button
				type="button"
				ref={trigger}
				className="dropdown-trigger"
				role="combobox"
				aria-label={props.label}
				aria-describedby={props.noteId}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-controls={id}
				data-value={props.value}
				disabled={props.disabled}
				title={props.title}
				popoverTarget={id}
				onKeyDown={event => {
					if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
						event.preventDefault();
						panel.current?.showPopover();
					}
				}}
			>
				{props.trigger}
			</button>
			<div
				popover="auto"
				id={id}
				ref={panel}
				role="dialog"
				aria-label={props.label}
				className={`dropdown-list composer-picker ${props.kind}-picker`}
				onToggle={event => {
					const visible = event.currentTarget.matches(':popover-open');
					setOpen(visible);
					if (!visible) props.onClose?.();
				}}
				onBlur={event => {
					if (
						event.relatedTarget &&
						!event.currentTarget.contains(event.relatedTarget) &&
						event.relatedTarget !== trigger.current
					)
						close();
				}}
				onKeyDown={event => {
					if (event.key === 'Escape') {
						event.preventDefault();
						event.stopPropagation();
						close();
						trigger.current?.focus();
					}
				}}
			>
				{open &&
					props.children(() => {
						close();
						trigger.current?.focus();
					})}
			</div>
		</div>
	);
}

export function ModePicker(
	props: PickerProps & {
		mode: NanocoderMode;
		defaultMode: DefaultMode;
		onMode(mode: NanocoderMode): void;
		onDefault?(mode: DefaultMode): void;
	},
) {
	const {mode, defaultMode, onDefault} = props;
	return (
		<Picker
			{...props}
			kind="mode"
			value={mode}
			trigger={
				<>
					<ModeIcon mode={mode} />
					<span className="dropdown-value">{modes[mode][0]}</span>
				</>
			}
		>
			{close => (
				<>
					<div role="listbox" aria-label={props.label}>
						{modeGroups.map(({label, values}) => (
							<div key={label} role="group" aria-label={label}>
								<div className="mode-heading" aria-hidden="true">
									{label}
								</div>
								{values.map(value => (
									<button
										type="button"
										key={value}
										role="option"
										data-value={value}
										data-initial={value === mode || undefined}
										aria-selected={value === mode}
										tabIndex={value === mode ? 0 : -1}
										onKeyDown={event => {
											const index = modeOrder.indexOf(value);
											const target =
												event.key.length === 1 &&
												!event.ctrlKey &&
												!event.metaKey &&
												!event.altKey
													? typeAheadIndex(modeOrder, index, event.key)
													: nextIndex(index, event.key, modeOrder.length);
											if (target === null) return;
											event.preventDefault();
											event.currentTarget
												.closest('[role="listbox"]')
												?.querySelectorAll<HTMLButtonElement>('[role="option"]')
												[target]?.focus();
										}}
										onClick={() => {
											close();
											if (value !== 'yolo' || mode !== 'yolo')
												props.onMode(value);
										}}
									>
										<ModeIcon mode={value} />
										<span>
											{modes[value][0]}
											<small>{modes[value][1]}</small>
										</span>
										{mode === value && <Check size={16} />}
									</button>
								))}
							</div>
						))}
					</div>
					{onDefault && (
						<div className="mode-picker-default">
							Project default: {modes[defaultMode][0]}
							{mode !== defaultMode && mode !== 'yolo' && (
								<button
									type="button"
									onClick={() => {
										close();
										onDefault(mode);
									}}
								>
									Set {modes[mode][0]}
								</button>
							)}
						</div>
					)}
					<div className="mode-picker-note">
						Pre-approved tools run without asking.
					</div>
				</>
			)}
		</Picker>
	);
}

function current(control: ModelControl) {
	return (
		control.options.find(o => o.value === control.value)?.label ?? control.value
	);
}

interface ModelProps extends PickerProps {
	model: ModelControl;
	provider?: ModelControl;
	effort?: ModelControl;
	requested: boolean;
	onClose(): void;
	onConfig(id: ProjectConfigSelect['id'], value: string): void;
	onSetup?(): void;
	scope: string;
}

export function ModelPicker(props: ModelProps) {
	const {model, provider, effort} = props;
	const providerName = provider && current(provider);
	return (
		<Picker
			{...props}
			kind="model"
			value={model.value}
			title={effort?.valueLabel}
			trigger={
				<>
					{!providerName && <ProviderLogo id="" />}
					<span className="dropdown-value">{current(model)}</span>
					{effort && <small>{current(effort)}</small>}
				</>
			}
		>
			{close => <ModelPanel {...props} close={close} />}
		</Picker>
	);
}

function ModelPanel({
	model,
	provider,
	effort,
	scope,
	onConfig,
	onSetup,
	close,
}: ModelProps & {close(): void}) {
	const [query, setQuery] = React.useState('');
	const [saved, setSaved] = React.useState(loadFavourites);
	const [starred, setStarred] = React.useState(false);
	const [preview, setPreview] = React.useState<string>();
	const [cursor, setCursor] = React.useState(0);
	const input = React.useRef<HTMLInputElement>(null);
	const reveal = React.useCallback((node: HTMLButtonElement | null) => {
		node?.scrollIntoView({block: 'nearest'});
	}, []);
	const listId = React.useId();
	const providers = provider?.options.filter(o => !o.select) ?? [];
	const other = providers.find(
		o => o.value === preview && o.value !== provider?.value,
	);
	const providerKey = provider?.value ?? '';
	const providerName = provider ? current(provider) : 'Models';
	const results = filterModels(
		model.options,
		providerKey,
		query,
		starred ? saved : undefined,
	);
	const index = Math.min(cursor, results.length - 1);
	function browse(favourites: boolean, value?: string) {
		setStarred(favourites);
		setPreview(value);
		setQuery('');
		setCursor(0);
		if (!value || value === providerKey) input.current?.focus();
	}
	function choose(i: number) {
		const option = results[i];
		if (!option || other) return;
		close();
		if (option.value !== model.value) onConfig('model', option.value);
	}
	return (
		<>
			<div className="model-picker-body">
				<div className="model-providers">
					{providers.map(o => (
						<button
							type="button"
							key={o.value}
							title={o.label}
							aria-label={o.label}
							aria-pressed={
								!starred && o.value === (other?.value ?? providerKey)
							}
							onClick={() => browse(false, o.value)}
						>
							<ProviderLogo id={o.label} />
						</button>
					))}
				</div>
				<div className="model-results">
					{other ? (
						<div className="model-empty">
							Change provider for {scope} to see its models.
							<button
								type="button"
								onClick={() => {
									close();
									onConfig('provider', other.value);
								}}
							>
								Switch to {other.label}
							</button>
						</div>
					) : (
						<>
							<div className="model-search">
								<Search size={17} />
								<input
									data-initial
									ref={input}
									placeholder="Search models"
									aria-label="Search models"
									role="combobox"
									aria-expanded="true"
									aria-controls={listId}
									aria-activedescendant={
										index >= 0 ? `${listId}-${index}` : undefined
									}
									value={query}
									onChange={event => {
										setQuery(event.target.value);
										setCursor(0);
									}}
									onKeyDown={event => {
										if (event.nativeEvent.isComposing) return;
										if (event.ctrlKey && /^[1-5]$/.test(event.key)) {
											event.preventDefault();
											event.stopPropagation();
											choose(Number(event.key) - 1);
										} else if (event.key === 'Enter') {
											event.preventDefault();
											choose(index);
										} else if (
											event.key === 'ArrowDown' ||
											event.key === 'ArrowUp'
										) {
											event.preventDefault();
											setCursor(
												nextIndex(index, event.key, results.length) ?? 0,
											);
										}
									}}
								/>
								{query && (
									<button
										type="button"
										aria-label="Clear model search"
										onClick={() => browse(starred)}
									>
										<X size={14} />
									</button>
								)}
								<button
									type="button"
									title="Favourites"
									aria-label="Favourites"
									aria-pressed={starred}
									onClick={() => browse(!starred)}
								>
									<Star size={15} fill={starred ? 'currentColor' : 'none'} />
								</button>
							</div>
							<div
								role="listbox"
								id={listId}
								aria-label="Models"
								className="model-options"
							>
								{results.map((o, i) => {
									const checked = saved.some(
										([p, m]) => p === providerKey && m === o.value,
									);
									return (
										<div
											className="model-option"
											key={o.value}
											data-active={index === i || undefined}
											onPointerMove={event => {
												if (event.movementX || event.movementY) setCursor(i);
											}}
										>
											<button
												type="button"
												role="option"
												tabIndex={-1}
												id={`${listId}-${i}`}
												ref={index === i ? reveal : undefined}
												data-value={o.value}
												aria-keyshortcuts={
													i < 5 ? `Control+${i + 1}` : undefined
												}
												aria-selected={model.value === o.value}
												title={o.label}
												onClick={() => choose(i)}
											>
												<ProviderLogo id={providerName} />
												<span className="dropdown-value">{o.label}</span>
												{model.value === o.value && <Check size={15} />}
											</button>
											<button
												type="button"
												aria-label={`${checked ? 'Unstar' : 'Star'} ${o.label}`}
												aria-pressed={checked}
												onClick={() => {
													setSaved(
														toggleFavourite(saved, providerKey, o.value),
													);
													input.current?.focus();
												}}
											>
												<Star
													size={14}
													fill={checked ? 'currentColor' : 'none'}
												/>
											</button>
											{query && i < 5 && <kbd>Ctrl+{i + 1}</kbd>}
										</div>
									);
								})}
							</div>
							{!results.length && (
								<div className="model-empty">
									{query
										? 'No matching models'
										: starred
											? 'No favourites yet'
											: 'No models available'}
									{(query || starred) && (
										<button
											type="button"
											onClick={() => browse(query ? starred : false)}
										>
											{query ? 'Clear search' : 'Browse models'}
										</button>
									)}
								</div>
							)}
						</>
					)}
				</div>
				<div className="model-effort">
					<div>Effort</div>
					{effort && !other ? (
						effort.options.map(o => (
							<button
								type="button"
								key={o.value}
								aria-pressed={o.value === effort.value}
								title={o.description}
								onClick={() => {
									close();
									if (o.value !== effort.value)
										onConfig('reasoning_effort', o.value);
								}}
							>
								{o.label}
								{o.value === effort.value && <Check size={15} />}
							</button>
						))
					) : (
						<small>No effort levels</small>
					)}
				</div>
			</div>
			<div className="model-picker-foot">
				<ProviderLogo id={other?.label ?? providerName} />
				<span className="dropdown-value">{other?.label ?? providerName}</span>
				{onSetup && (
					<button
						type="button"
						title="Provider settings"
						aria-label="Provider settings"
						onClick={() => {
							close();
							onSetup();
						}}
					>
						<Settings2 size={14} />
					</button>
				)}
				<span className="dropdown-value" title={scope}>
					{scope}
				</span>
			</div>
		</>
	);
}

export function ProviderPicker(
	props: PickerProps & {
		control: ModelControl;
		compact: boolean;
		requested: boolean;
		onClose(): void;
		onChange(value: string): void;
	},
) {
	const label = current(props.control);
	return (
		<Dropdown
			className={`composer-pill composer-provider${props.compact ? ' provider-mark' : ''}`}
			placement="up"
			align="end"
			aria-label={props.label}
			aria-describedby={props.noteId}
			prefix={<ProviderLogo id={label} />}
			valueTitle={label}
			valueLabel={props.compact ? '' : label}
			value={props.control.value}
			options={props.control.options}
			disabled={props.disabled}
			open={props.requested || undefined}
			onOpenChange={open => {
				if (!open) props.onClose();
			}}
			onChange={props.onChange}
		/>
	);
}
