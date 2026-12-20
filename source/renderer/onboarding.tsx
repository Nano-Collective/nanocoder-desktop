import * as React from 'react';
import logoUrl from '@/renderer/assets/nano-collective-avatar.png';
import {Dropdown} from '@/renderer/dropdown';
import {
	glowField,
	HALFTONE_CELL,
	HALFTONE_STILL_TIME,
	type HalftonePalette,
	halftonePalette,
	parseColour,
	placeGlyph,
	quietField,
	renderFrame,
} from '@/renderer/halftone';
import {Icon} from '@/renderer/icons';
import {
	advancesOnEnter,
	needsOnboarding,
	nextStep,
	ONBOARDING_MODES,
	ONBOARDING_STEPS,
	type OnboardingStep,
	previousStep,
	radioStep,
	stepNumber,
} from '@/renderer/onboarding-model';
import {
	ProfileController,
	type ProfileState,
} from '@/renderer/profile-controller';
import type {ThemeChoice} from '@/renderer/theme';
import {Button} from '@/renderer/ui';
import {useSettings} from '@/renderer/use-settings';
import {useEffectiveTheme} from '@/renderer/use-theme';
import {bodyFontLabel, bodyFonts} from '@/shared/fonts';
import type {DefaultMode} from '@/shared/ipc';
import {PROFILE_ROLES} from '@/shared/profile';

const THEMES: readonly ThemeChoice[] = ['dark', 'light', 'system'];
// About fifteen frames a second is enough for a slow glow.
const FRAME_INTERVAL = 66;

/** Shows the first-run steps instead of the workspace until they are finished or skipped. */
export function FirstRun({children}: {children: React.ReactNode}) {
	const [phase, setPhase] = React.useState<
		'checking' | 'onboarding' | 'workspace'
	>('checking');
	React.useEffect(() => {
		let live = true;
		const decide = async () => {
			const settings = await window.desktop.getSettings({});
			// Returning users skip the project scan, which can be slow on an unavailable volume.
			if (!settings.ok || settings.value.onboardingCompleted) return false;
			const [projects, info] = await Promise.all([
				window.desktop.listProjects({}),
				window.desktop.getAppInfo(),
			]);
			// A store set aside after a failed read looks new, but the workspace must say so once.
			if (!info.ok || info.value.recoveredDatabase) return false;
			return (
				projects.ok && needsOnboarding(settings.value, projects.value.length)
			);
		};
		decide()
			// A first run that cannot be read never keeps anyone from the workspace.
			.catch(() => false)
			.then(show => {
				if (live) setPhase(show ? 'onboarding' : 'workspace');
			});
		return () => {
			live = false;
		};
	}, []);
	if (phase === 'checking') return null;
	if (phase === 'onboarding')
		return <Onboarding onDone={() => setPhase('workspace')} />;
	return <>{children}</>;
}

function prefersReducedMotion(): boolean {
	return (
		typeof window.matchMedia === 'function' &&
		window.matchMedia('(prefers-reduced-motion: reduce)').matches
	);
}

// Null when a token cannot be read, and then the decorative background stays bare.
function readPalette(): HalftonePalette | null {
	const style = getComputedStyle(document.documentElement);
	const read = (name: string) => parseColour(style.getPropertyValue(name));
	const surface = read('--colors-surface');
	const surfaceElevated = read('--colors-surface-elevated');
	const primarySoft = read('--colors-primary-soft');
	const primary = read('--colors-primary');
	const onSurface = read('--colors-on-surface');
	if (!surface || !surfaceElevated || !primarySoft || !primary || !onSurface)
		return null;
	return halftonePalette(
		{surface, surfaceElevated, primarySoft, primary, onSurface},
		document.documentElement.dataset.theme === 'light',
	);
}

function Halftone({quiet}: {quiet: React.RefObject<HTMLElement | null>}) {
	const canvas = React.useRef<HTMLCanvasElement>(null);
	const [still, setStill] = React.useState(prefersReducedMotion);
	React.useEffect(() => {
		if (typeof window.matchMedia !== 'function') return;
		const media = window.matchMedia('(prefers-reduced-motion: reduce)');
		const change = () => setStill(media.matches);
		media.addEventListener('change', change);
		return () => media.removeEventListener('change', change);
	}, []);

	React.useEffect(() => {
		const element = canvas.current;
		const host = element?.parentElement;
		const context = element?.getContext('2d');
		if (!element || !host || !context) return;
		let palette = readPalette();
		let grid: {
			cols: number;
			rows: number;
			block: number;
			glow: Float32Array;
			field: Float32Array;
			image: ImageData;
		} | null = null;
		const draw = (time: number) => {
			if (!grid || !palette) return;
			renderFrame(
				grid.image.data,
				grid.field,
				grid.cols,
				grid.rows,
				grid.block,
				palette,
				still ? HALFTONE_STILL_TIME : time,
			);
			context.putImageData(grid.image, 0, 0);
		};
		const quieten = () => {
			if (!grid) return;
			grid.field = grid.glow.slice();
			const box = quiet.current?.getBoundingClientRect();
			const origin = host.getBoundingClientRect();
			quietField(
				grid.field,
				grid.cols,
				grid.rows,
				box
					? {
							left: (box.left - origin.left) / HALFTONE_CELL,
							top: (box.top - origin.top) / HALFTONE_CELL,
							right: (box.right - origin.left) / HALFTONE_CELL,
							bottom: (box.bottom - origin.top) / HALFTONE_CELL,
						}
					: null,
				grid.block * 0.8,
			);
		};
		const layout = () => {
			const cols = Math.ceil(host.clientWidth / HALFTONE_CELL);
			const rows = Math.ceil(host.clientHeight / HALFTONE_CELL);
			if (cols === 0 || rows === 0) {
				grid = null;
				return;
			}
			if (!grid || grid.cols !== cols || grid.rows !== rows) {
				element.width = cols;
				element.height = rows;
				element.style.width = `${cols * HALFTONE_CELL}px`;
				element.style.height = `${rows * HALFTONE_CELL}px`;
				const glow = glowField(cols, rows);
				grid = {
					cols,
					rows,
					block: placeGlyph(cols, rows).block,
					glow,
					field: glow,
					image: context.createImageData(cols, rows),
				};
			}
			quieten();
			draw(performance.now());
		};
		const resize = new ResizeObserver(layout);
		resize.observe(host);
		if (quiet.current) resize.observe(quiet.current);
		const scroller = quiet.current?.closest('.onboarding-scroll');
		scroller?.addEventListener('scroll', layout, {passive: true});
		const theme = new MutationObserver(() => {
			palette = readPalette();
			draw(performance.now());
		});
		theme.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-theme'],
		});
		layout();
		let frame = 0;
		let last = 0;
		if (!still) {
			const tick = (time: number) => {
				frame = requestAnimationFrame(tick);
				if (time - last < FRAME_INTERVAL) return;
				last = time;
				draw(time);
			};
			frame = requestAnimationFrame(tick);
		}
		return () => {
			cancelAnimationFrame(frame);
			resize.disconnect();
			theme.disconnect();
			scroller?.removeEventListener('scroll', layout);
		};
	}, [still, quiet]);

	return (
		<canvas
			ref={canvas}
			className="onboarding-halftone"
			aria-hidden="true"
			data-motion={still ? 'still' : 'live'}
		/>
	);
}

function Segmented<T extends string>({
	labelledBy,
	options,
	value,
	disabled,
	onChange,
}: {
	labelledBy: string;
	options: readonly T[];
	value: T | null;
	disabled?: boolean;
	onChange(value: T): void;
}) {
	return (
		<div
			className="onboarding-segments"
			role="radiogroup"
			aria-labelledby={labelledBy}
		>
			{options.map((option, index) => (
				<button
					key={option}
					type="button"
					role="radio"
					className="onboarding-segment"
					aria-checked={value === option}
					tabIndex={
						value === option || (value === null && index === 0) ? 0 : -1
					}
					disabled={disabled}
					onClick={() => onChange(option)}
					onKeyDown={event => {
						const next = radioStep(event.key, index, options.length);
						if (next === null) return;
						event.preventDefault();
						const sibling = event.currentTarget.parentElement?.children[next];
						if (sibling instanceof HTMLElement) sibling.focus();
						onChange(options[next]);
					}}
				>
					{option}
				</button>
			))}
		</div>
	);
}

interface StepProps {
	form: React.RefObject<HTMLFormElement | null>;
	busy: boolean;
	onSkip(): void;
}

function StepActions({
	primary,
	busy,
	onBack,
	onSkip,
}: {
	primary: string;
	busy: boolean;
	onBack?: () => void;
	onSkip(): void;
}) {
	return (
		<div className="onboarding-actions">
			{onBack && (
				<button
					type="button"
					className="onboarding-quiet onboarding-back"
					disabled={busy}
					onClick={onBack}
				>
					<Icon name="back" size={14} />
					back
				</button>
			)}
			<span className="onboarding-spacer" />
			<button
				type="button"
				className="onboarding-quiet"
				aria-label="skip setup"
				disabled={busy}
				onClick={onSkip}
			>
				skip
			</button>
			<Button
				type="submit"
				className="onboarding-primary"
				keyHint="↵"
				disabled={busy}
			>
				{primary}
			</Button>
		</div>
	);
}

// Each step announces itself by moving focus to its heading when it opens.
function useStepHeading() {
	const heading = React.useRef<HTMLHeadingElement>(null);
	React.useEffect(() => {
		const scroller = heading.current?.closest('.onboarding-scroll');
		if (scroller) scroller.scrollTop = 0;
		heading.current?.focus({preventScroll: true});
	}, []);
	return heading;
}

function WelcomeStep({
	form,
	busy,
	version,
	onNext,
	onSkip,
}: StepProps & {version: string | null; onNext(): void}) {
	const headingId = React.useId();
	const heading = useStepHeading();
	return (
		<form
			ref={form}
			className="onboarding-step onboarding-welcome"
			aria-labelledby={headingId}
			noValidate
			onSubmit={event => {
				event.preventDefault();
				onNext();
			}}
		>
			<img
				className="onboarding-logo"
				src={logoUrl}
				alt="Nano Collective"
				width={56}
				height={56}
			/>
			<p className="onboarding-meta">
				<span>Nanocoder Desktop</span>
				{version && (
					<>
						<span aria-hidden="true">/</span>
						<code>v{version}</code>
					</>
				)}
				<span aria-hidden="true">/</span>
				<span>Nano Collective</span>
			</p>
			<h1 id={headingId} ref={heading} tabIndex={-1}>
				Your local coding workspace
			</h1>
			<div className="onboarding-actions onboarding-actions--centre">
				<Button
					type="submit"
					className="onboarding-primary"
					keyHint="↵"
					disabled={busy}
				>
					get started
				</Button>
				<button
					type="button"
					className="onboarding-quiet"
					aria-label="skip setup"
					disabled={busy}
					onClick={onSkip}
				>
					skip
				</button>
			</div>
		</form>
	);
}

function StepTitle({id, children}: {id: string; children: string}) {
	const heading = useStepHeading();
	return (
		<header className="onboarding-title">
			<img
				className="onboarding-logo onboarding-logo--small"
				src={logoUrl}
				alt=""
				width={34}
				height={34}
			/>
			<h1 id={id} ref={heading} tabIndex={-1}>
				{children}
			</h1>
		</header>
	);
}

function PreferencesStep({
	form,
	busy,
	settings,
	error,
	mac,
	onTheme,
	onUpdate,
	onBack,
	onNext,
	onSkip,
}: StepProps & {
	settings: ReturnType<typeof useSettings>['settings'];
	error: string | null;
	mac: boolean;
	onTheme(theme: ThemeChoice): void;
	onUpdate: ReturnType<typeof useSettings>['update'];
	onBack(): void;
	onNext(): void;
}) {
	const id = React.useId();
	return (
		<form
			ref={form}
			className="onboarding-step"
			aria-labelledby={`${id}-heading`}
			noValidate
			onSubmit={event => {
				event.preventDefault();
				onNext();
			}}
		>
			<StepTitle id={`${id}-heading`}>Make it yours</StepTitle>
			<div className="onboarding-rows">
				<div className="onboarding-row">
					<span className="onboarding-label" id={`${id}-theme`}>
						theme
					</span>
					<Segmented
						labelledBy={`${id}-theme`}
						options={THEMES}
						value={settings.theme}
						onChange={onTheme}
					/>
				</div>
				<div className="onboarding-row">
					<span className="onboarding-label" id={`${id}-font`}>
						body font
					</span>
					<Dropdown
						className="onboarding-font"
						aria-label="body font"
						value={settings.bodyFont}
						options={bodyFonts.map(font => ({
							value: font,
							label: bodyFontLabel(font, mac),
						}))}
						placement="down"
						onChange={value =>
							void onUpdate({bodyFont: value as (typeof bodyFonts)[number]})
						}
					/>
				</div>
				<div className="onboarding-row">
					<span className="onboarding-label" id={`${id}-mode`}>
						default mode
					</span>
					<Segmented
						labelledBy={`${id}-mode`}
						options={ONBOARDING_MODES}
						value={settings.defaultMode}
						onChange={(mode: DefaultMode) => void onUpdate({defaultMode: mode})}
					/>
				</div>
			</div>
			{error && (
				<p className="onboarding-error" role="alert">
					{error}
				</p>
			)}
			<StepActions
				primary="continue"
				busy={busy}
				onBack={onBack}
				onSkip={onSkip}
			/>
		</form>
	);
}

// Its own controller, so a name typed and then skipped never reaches Settings.
function useOnboardingProfile() {
	const [controller] = React.useState(
		() => new ProfileController(window.desktop.profile),
	);
	const state = React.useSyncExternalStore(
		controller.subscribe,
		controller.snapshot,
	);
	React.useEffect(() => {
		void controller.load();
	}, [controller]);
	return {state, controller};
}

function ProfileStep({
	form,
	busy,
	profile: state,
	controller,
	onBack,
	onFinish,
	onSkip,
}: StepProps & {
	profile: ProfileState;
	controller: ProfileController;
	onBack(): void;
	onFinish(): void;
}) {
	const id = React.useId();
	const nameInput = React.useRef<HTMLInputElement>(null);
	const [saving, setSaving] = React.useState(false);
	const roles = React.useRef<HTMLDivElement>(null);
	const upload = React.useRef<HTMLButtonElement>(null);
	const wasChoosing = React.useRef(false);
	// Disabling the upload button while the picker is open drops its focus, so it comes back after.
	React.useEffect(() => {
		if (
			wasChoosing.current &&
			!state.choosing &&
			document.activeElement === document.body
		)
			upload.current?.focus();
		wasChoosing.current = state.choosing;
	}, [state.choosing]);
	// An upload still being read would otherwise be superseded by a later change.
	const locked = busy || saving || state.choosing;
	const avatar = state.profile?.avatar;
	const name = state.draftName ?? state.profile?.name ?? '';
	return (
		<form
			ref={form}
			className="onboarding-step"
			aria-labelledby={`${id}-heading`}
			noValidate
			onSubmit={async event => {
				event.preventDefault();
				if (locked) return;
				// An untouched empty name is checked too, as the step asks for one.
				if (state.draftName === null && !state.profile?.name)
					controller.setDraftName('');
				setSaving(true);
				const saved = await controller.saveName();
				setSaving(false);
				if (saved) onFinish();
				else if (controller.snapshot().nameProblem) nameInput.current?.focus();
			}}
		>
			<StepTitle id={`${id}-heading`}>Your profile</StepTitle>
			<div className="onboarding-rows">
				<div className="onboarding-row">
					<span className="onboarding-label">avatar</span>
					<div className="onboarding-avatar-row">
						{avatar ? (
							<img
								className="onboarding-avatar"
								data-kind={avatar.kind}
								src={avatar.url}
								alt={
									avatar.kind === 'image'
										? 'your uploaded avatar'
										: 'your generated avatar'
								}
								width={44}
								height={44}
								draggable={false}
							/>
						) : (
							<span className="onboarding-avatar" aria-hidden="true" />
						)}
						<Button
							ref={upload}
							disabled={locked}
							onClick={() => void controller.chooseImage()}
						>
							<Icon name="upload" size={14} />
							upload image
						</Button>
						<Button
							disabled={locked}
							onClick={() => void controller.randomise()}
						>
							<Icon name="shuffle" size={14} />
							randomise
						</Button>
					</div>
				</div>
				<div className="onboarding-row">
					<label className="onboarding-label" htmlFor={`${id}-name`}>
						name
					</label>
					<div className="onboarding-field">
						<input
							ref={nameInput}
							id={`${id}-name`}
							className="onboarding-input"
							type="text"
							autoComplete="name"
							spellCheck={false}
							placeholder="your name"
							aria-invalid={state.nameProblem !== null}
							aria-describedby={
								state.nameProblem ? `${id}-name-error` : undefined
							}
							value={name}
							required
							readOnly={saving}
							disabled={busy}
							onChange={event => controller.setDraftName(event.target.value)}
						/>
						{state.nameProblem && (
							<p
								id={`${id}-name-error`}
								className="onboarding-error"
								role="alert"
							>
								{state.nameProblem}
							</p>
						)}
					</div>
				</div>
				<div className="onboarding-row">
					<span className="onboarding-label" id={`${id}-role`}>
						role
					</span>
					<div className="onboarding-avatar-row" ref={roles}>
						<Segmented
							labelledBy={`${id}-role`}
							options={PROFILE_ROLES}
							value={state.profile?.role ?? null}
							disabled={locked}
							onChange={role => void controller.setRole(role)}
						/>
						{state.profile?.role && (
							<button
								type="button"
								className="onboarding-quiet"
								aria-label="clear role"
								disabled={locked}
								onClick={async () => {
									// The clear button goes with the role, so focus moves to the first role.
									if (await controller.setRole(null))
										roles.current
											?.querySelector<HTMLElement>('[role="radio"]')
											?.focus();
								}}
							>
								clear
							</button>
						)}
					</div>
				</div>
			</div>
			{state.error && (
				<p className="onboarding-error" role="alert">
					{state.error}
				</p>
			)}
			<StepActions
				primary="enter workspace"
				busy={locked}
				onBack={onBack}
				onSkip={onSkip}
			/>
		</form>
	);
}

function Onboarding({onDone}: {onDone(): void}) {
	const {settings, loaded, error, current, update} = useSettings();
	const {applyChoice} = useEffectiveTheme(settings.theme, loaded);
	const [step, setStep] = React.useState<OnboardingStep>('welcome');
	const [leaving, setLeaving] = React.useState(false);
	const [version, setVersion] = React.useState<string | null>(null);
	const profile = useOnboardingProfile();
	const content = React.useRef<HTMLDivElement>(null);
	const form = React.useRef<HTMLFormElement>(null);
	const leavingRef = React.useRef(false);
	const mac = navigator.platform.startsWith('Mac');

	React.useEffect(() => {
		let live = true;
		void window.desktop.getAppInfo().then(result => {
			if (live && result.ok) setVersion(result.value.version);
		});
		return () => {
			live = false;
		};
	}, []);

	React.useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const target = event.target instanceof HTMLElement ? event.target : null;
			const enter = advancesOnEnter(
				event,
				target && {
					tagName: target.tagName,
					role: target.getAttribute('role'),
					isContentEditable: target.isContentEditable,
				},
			);
			if (!enter) return;
			event.preventDefault();
			form.current?.requestSubmit();
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, []);

	const finish = React.useCallback(async () => {
		if (leavingRef.current) return;
		leavingRef.current = true;
		setLeaving(true);
		// A flag that fails to save only means the steps show again next time.
		await update({onboardingCompleted: true});
		onDone();
	}, [update, onDone]);

	const go = (next: OnboardingStep | null) => {
		if (next) setStep(next);
	};
	const common = {form, busy: leaving, onSkip: () => void finish()};
	const number = stepNumber(step);

	return (
		<main className="onboarding" aria-label="set up Nanocoder Desktop">
			<Halftone quiet={content} />
			<span
				className="onboarding-cross onboarding-cross--tl"
				aria-hidden="true"
			/>
			<span
				className="onboarding-cross onboarding-cross--tr"
				aria-hidden="true"
			/>
			<span
				className="onboarding-cross onboarding-cross--bl"
				aria-hidden="true"
			/>
			<span
				className="onboarding-cross onboarding-cross--br"
				aria-hidden="true"
			/>
			<div
				className="onboarding-progress"
				role="progressbar"
				aria-label="setup progress"
				aria-valuemin={1}
				aria-valuemax={ONBOARDING_STEPS.length}
				aria-valuenow={number}
				aria-valuetext={`step ${number} of ${ONBOARDING_STEPS.length}`}
			>
				{ONBOARDING_STEPS.map(item => (
					<span key={item} data-current={item === step || undefined} />
				))}
			</div>
			<div className="onboarding-scroll">
				<div className="onboarding-content" ref={content}>
					{step === 'welcome' && (
						<WelcomeStep
							{...common}
							version={version}
							onNext={() => go(nextStep(step))}
						/>
					)}
					{step === 'preferences' && (
						<PreferencesStep
							{...common}
							settings={settings}
							error={error}
							mac={mac}
							onTheme={theme =>
								void update({theme}).then(result => {
									if (result.ok) applyChoice(current().theme);
								})
							}
							onUpdate={update}
							onBack={() => go(previousStep(step))}
							onNext={() => go(nextStep(step))}
						/>
					)}
					{step === 'profile' && (
						<ProfileStep
							{...common}
							profile={profile.state}
							controller={profile.controller}
							onBack={() => go(previousStep(step))}
							onFinish={() => void finish()}
						/>
					)}
				</div>
			</div>
		</main>
	);
}
