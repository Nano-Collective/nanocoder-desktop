import * as React from 'react';
import {Crosshairs, Halftone} from '@/renderer/halftone-canvas';
import {ProviderLogo} from '@/renderer/provider-logo';

// Shipped marks for a few of the local and cloud providers Nanocoder can set up.
const STRIP_PROVIDERS = [
	'ollama',
	'lmstudio',
	'anthropic',
	'openai',
	'groq',
] as const;
// Below the pale core, so the mark stays behind the work rather than greeting it.
const STAGE_GLOW = 0.45;

/** The still backdrop behind an empty thread, and a way to connect a provider while none exists. */
export function ArrivalStage({
	composer,
	onAddProvider,
	terminalProviderSetup,
}: {
	composer: React.RefObject<HTMLElement | null>;
	onAddProvider?(opener: HTMLElement): void;
	terminalProviderSetup?: boolean;
}) {
	const strip = React.useRef<HTMLButtonElement>(null);
	const guidance = React.useRef<HTMLParagraphElement>(null);
	const noteId = React.useId();
	const hasStrip = onAddProvider !== undefined;
	const hasGuidance = !hasStrip && Boolean(terminalProviderSetup);
	const quiet = React.useMemo(
		() =>
			hasStrip
				? [composer, strip]
				: hasGuidance
					? [composer, guidance]
					: [composer],
		[composer, hasStrip, hasGuidance],
	);
	return (
		<>
			<div className="arrival-backdrop" aria-hidden="true">
				<Halftone
					className="arrival-halftone"
					quiet={quiet}
					still
					strength={STAGE_GLOW}
				/>
				<Crosshairs />
			</div>
			{onAddProvider ? (
				<button
					ref={strip}
					type="button"
					className="provider-strip"
					aria-haspopup="dialog"
					aria-label="Connect a provider"
					aria-describedby={noteId}
					onClick={event => onAddProvider(event.currentTarget)}
				>
					<span className="provider-strip-marks" aria-hidden="true">
						{STRIP_PROVIDERS.map(id => (
							<ProviderLogo key={id} id={id} />
						))}
					</span>
					<span className="provider-strip-copy">
						<span className="provider-strip-title">Connect a provider</span>
						<span className="provider-strip-note" id={noteId}>
							Local or cloud models via Nanocoder
						</span>
					</span>
				</button>
			) : hasGuidance ? (
				<p ref={guidance} className="arrival-provider-note">
					Need a provider? Run <code>nanocoder</code> in a terminal and enter{' '}
					<code>/settings providers</code>.
				</p>
			) : null}
		</>
	);
}

/** The question above an empty thread's composer. */
export function ArrivalHeading({logoSrc}: {logoSrc: string}) {
	return (
		<div className="arrival-heading">
			<img
				className="arrival-logo"
				src={logoSrc}
				alt=""
				width={40}
				height={40}
			/>
			<h2>What should we work on?</h2>
		</div>
	);
}
