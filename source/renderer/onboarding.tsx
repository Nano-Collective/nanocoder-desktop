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
	type Rgb,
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
import type {ThemeChoice} from '@/renderer/theme';
import {Button} from '@/renderer/ui';
import {useSettings} from '@/renderer/use-settings';
import {useEffectiveTheme} from '@/renderer/use-theme';
import {bodyFontLabel, bodyFonts} from '@/shared/fonts';
import type {DefaultMode} from '@/shared/ipc';
import {
	type LocalProfile,
	MAX_PROFILE_NAME_LENGTH,
	PROFILE_ROLES,
	type ProfileRole,
	profileNameProblem,
} from '@/shared/profile';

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
		Promise.all([
			window.desktop.getSettings({}),
			window.desktop.listProjects({}),
		])
			.then(
				([settings, projects]) =>
					settings.ok &&
					projects.ok &&
					needsOnboarding(settings.value, projects.value.length),
			)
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

function readPalette(): HalftonePalette {
	const style = getComputedStyle(document.documentElement);
	const read = (name: string, fallback: Rgb) =>
		parseColour(style.getPropertyValue(name)) ?? fallback;
	return halftonePalette(
		{
			surface: read('--colors-surface', [22, 22, 22]),
			surfaceElevated: read('--colors-surface-elevated', [38, 38, 38]),
			primarySoft: read('--colors-primary-soft', [32, 42, 59]),
			primary: read('--colors-primary', [122, 162, 247]),
			onSurface: read('--colors-on-surface', [230, 230, 230]),
		},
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
			if (!grid) return;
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

interface ProfileDraft {
	profile: LocalProfile | null;
	name: string;
	role: ProfileRole | null;
	loadError: string | null;
	edited: boolean;
}

// Read once when the steps open, so the avatar is ready and typing survives going back.
function useProfileDraft() {
	const [draft, setDraft] = React.useState<ProfileDraft>({
		profile: null,
		name: '',
		role: null,
		loadError: null,
		edited: false,
	});
	React.useEffect(() => {
		let live = true;
		void window.desktop.profile.get().then(result => {
			if (!live) return;
			setDraft(current => {
				if (!result.ok) return {...current, loadError: result.error.message};
				if (current.edited) return {...current, profile: result.value};
				return {
					...current,
					profile: result.value,
					name: result.value.name ?? '',
					role: result.value.role,
				};
			});
		});
		return () => {
			live = false;
		};
	}, []);
	return [draft, setDraft] as const;
}

function ProfileStep({
	form,
	busy,
	draft,
	setDraft,
	onBack,
	onFinish,
	onSkip,
}: StepProps & {
	draft: ProfileDraft;
	setDraft: React.Dispatch<React.SetStateAction<ProfileDraft>>;
	onBack(): void;
	onFinish(): void;
}) {
	const id = React.useId();
	const nameInput = React.useRef<HTMLInputElement>(null);
	const [nameError, setNameError] = React.useState<string | null>(null);
	const [message, setMessage] = React.useState<string | null>(null);
	const [pending, setPending] = React.useState<'avatar' | 'save' | null>(null);
	const locked = busy || pending !== null;
	const avatar = draft.profile?.avatar;
	const changeAvatar = async (
		request: () => ReturnType<typeof window.desktop.profile.chooseAvatarImage>,
	) => {
		setPending('avatar');
		setMessage(null);
		const result = await request();
		setPending(null);
		if (result.ok) {
			const profile = result.value;
			if (profile) setDraft(current => ({...current, profile}));
		} else if (result.error.code !== 'BUSY') setMessage(result.error.message);
	};
	return (
		<form
			ref={form}
			className="onboarding-step"
			aria-labelledby={`${id}-heading`}
			noValidate
			onSubmit={async event => {
				event.preventDefault();
				if (locked) return;
				const problem = profileNameProblem(draft.name);
				if (problem) {
					setNameError(problem);
					nameInput.current?.focus();
					return;
				}
				setPending('save');
				setMessage(null);
				const result = await window.desktop.profile.update({
					name: draft.name.trim(),
					role: draft.role,
				});
				if (!result.ok) {
					setPending(null);
					setMessage(result.error.message);
					return;
				}
				onFinish();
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
								alt="your avatar"
								width={44}
								height={44}
							/>
						) : (
							<span className="onboarding-avatar" aria-hidden="true" />
						)}
						<Button
							disabled={locked}
							onClick={() =>
								void changeAvatar(() =>
									window.desktop.profile.chooseAvatarImage(),
								)
							}
						>
							<Icon name="upload" size={14} />
							upload image
						</Button>
						<Button
							disabled={locked}
							onClick={() =>
								void changeAvatar(() =>
									window.desktop.profile.randomiseAvatar(),
								)
							}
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
							maxLength={MAX_PROFILE_NAME_LENGTH}
							placeholder="your name"
							aria-invalid={nameError !== null}
							aria-describedby={nameError ? `${id}-name-error` : undefined}
							value={draft.name}
							disabled={locked}
							onChange={event => {
								const name = event.target.value;
								setDraft(current => ({...current, name, edited: true}));
								setNameError(null);
							}}
						/>
						{nameError && (
							<p
								id={`${id}-name-error`}
								className="onboarding-error"
								role="alert"
							>
								{nameError}
							</p>
						)}
					</div>
				</div>
				<div className="onboarding-row">
					<span className="onboarding-label" id={`${id}-role`}>
						role
					</span>
					<Segmented
						labelledBy={`${id}-role`}
						options={PROFILE_ROLES}
						value={draft.role}
						disabled={locked}
						onChange={role =>
							setDraft(current => ({...current, role, edited: true}))
						}
					/>
				</div>
			</div>
			{(message ?? draft.loadError) && (
				<p className="onboarding-error" role="alert">
					{message ?? draft.loadError}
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
	const [draft, setDraft] = useProfileDraft();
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
							draft={draft}
							setDraft={setDraft}
							onBack={() => go(previousStep(step))}
							onFinish={() => void finish()}
						/>
					)}
				</div>
			</div>
		</main>
	);
}
