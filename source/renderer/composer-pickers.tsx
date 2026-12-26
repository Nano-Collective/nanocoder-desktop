import {Check, MessageCircle, Search, Settings2, Star, X} from 'lucide-react';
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
	normal: [
		'Normal',
		'Ask before making changes.',
		'M12 2.4 20 5.5v6.1c0 4.6-3.6 8-8 10-4.4-2-8-5.4-8-10V5.5Z M8.4 11.8l2.4 2.4 4.9-5.1',
	],
	'auto-accept': [
		'Auto-accept',
		'Allow routine edits. Ask before risky actions.',
		'M3 16 14.5 4.5l4 4L7 20l-5 1Z M12 7l4 4 M18.5 13v7 M15 16.5h7 M3 3v5 M.5 5.5h5',
	],
	plan: [
		'Plan',
		'Explore and propose changes before editing.',
		'M5 8v8 M9 5h11 M10 12h7 M9 19h11 M7.6 5a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 1 1 5.2 0 M7.6 19a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 1 1 5.2 0',
	],
	architect: [
		'Architect',
		'May edit files before you review the result.',
		'M14.5 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M12 1.5v2 M10.5 8 5 21 M13.5 8 19 21 M3 12c3 4.5 13 6 18-1 M12 13.7v4',
	],
	yolo: [
		'Yolo',
		'Skip every tool prompt, including shell commands.',
		'M13 2 4 14h7l-1 8 10-13h-8Z M3.5 4v3 M2 5.5h3 M19.5 17v4 M17.5 19h4',
	],
} satisfies Record<NanocoderMode, string[]>;
const modeOrder = Object.keys(modes) as NanocoderMode[];

function ModeIcon({mode, size}: {mode: NanocoderMode; size: number}) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			aria-hidden="true"
			stroke="currentColor"
			strokeWidth="1.7"
			fill="none"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={modes[mode][2]} />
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
					<ModeIcon mode={mode} size={17} />
					<span className="dropdown-value">{modes[mode][0]}</span>
				</>
			}
		>
			{close => (
				<>
					<div role="listbox" aria-label={props.label}>
						{modeOrder.map((value, index) => (
							<button
								type="button"
								key={value}
								role="option"
								data-value={value}
								data-initial={value === mode || undefined}
								aria-selected={value === mode}
								tabIndex={value === mode ? 0 : -1}
								onKeyDown={event => {
									const target =
										event.key.length === 1 &&
										!event.ctrlKey &&
										!event.metaKey &&
										!event.altKey
											? typeAheadIndex(modeOrder, index, event.key)
											: nextIndex(index, event.key, modeOrder.length);
									if (target === null) return;
									event.preventDefault();
									event.currentTarget.parentElement
										?.querySelectorAll('button')
										[target]?.focus();
								}}
								onClick={() => {
									close();
									if (value !== 'yolo' || mode !== 'yolo') props.onMode(value);
								}}
							>
								<ModeIcon mode={value} size={20} />
								<span>
									{modes[value][0]}
									<small>{modes[value][1]}</small>
								</span>
								{mode === value && <Check size={16} />}
							</button>
						))}
					</div>
					<div className="mode-picker-note">
						Pre-approved tools run without asking.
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
				</>
			)}
		</Picker>
	);
}

function logoId(label: string) {
	const id = label.trim().toLowerCase().replaceAll(' ', '-');
	return id === 'google' ? 'gemini' : id;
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
	const logo = logoId(providerName);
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
					<button
						type="button"
						title="Favourites"
						aria-label="Favourites"
						aria-pressed={starred}
						onClick={() => browse(!starred)}
					>
						<Star size={20} />
					</button>
					{providers.map(o => (
						<button
							type="button"
							key={o.value}
							title={o.label}
							aria-label={o.label}
							data-monogram={Array.from(o.label.trim())[0]?.toUpperCase()}
							aria-pressed={
								!starred && o.value === (other?.value ?? providerKey)
							}
							onClick={() => browse(false, o.value)}
						>
							<ProviderLogo id={logoId(o.label)} />
						</button>
					))}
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
							<Settings2 size={18} />
						</button>
					)}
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
									placeholder="Search models…"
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
												aria-selected={model.value === o.value}
												title={o.label}
												onClick={() => choose(i)}
											>
												<ProviderLogo id={logo} />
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
											{i < 5 && <kbd>Ctrl+{i + 1}</kbd>}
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
				<ProviderLogo id={other ? logoId(other.label) : logo} />
				<span className="dropdown-value">{other?.label ?? providerName}</span>
				<MessageCircle size={14} />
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
			prefix={<ProviderLogo id={logoId(label)} />}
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
