import * as React from 'react';
import {Icon} from '@/renderer/icons';
import type {ProfileState} from '@/renderer/profile-controller';
import {Button, Loading} from '@/renderer/ui';
import {useProfile} from '@/renderer/use-profile';
import {
	PROFILE_NAME_PROBLEMS,
	PROFILE_ROLES,
	type ProfileRole,
} from '@/shared/profile';

export interface ProfileEditorProps {
	state: ProfileState;
	onDraftName: (value: string) => void;
	onSaveName: () => void;
	onRole: (role: ProfileRole | null) => void;
	onRandomise: () => void;
	onUpload: () => void;
}

const UNSAVED_NOTE = 'not saved yet. press enter to save.';
// Hidden copies of every message share the feedback line's cell, so it is as
// tall as the longest one at any width and showing one never moves the rows.
const NAME_FEEDBACK = [
	...Object.values(PROFILE_NAME_PROBLEMS).map(message => ({
		message,
		className: 'profile-name-problem',
	})),
	{message: UNSAVED_NOTE, className: 'settings-note'},
];

// Arrow keys move through the roles and wrap at both ends, as radio groups do.
function nextRole(key: string, index: number): number | null {
	const count = PROFILE_ROLES.length;
	if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
	if (key === 'ArrowLeft' || key === 'ArrowUp')
		return (index - 1 + count) % count;
	if (key === 'Home') return 0;
	if (key === 'End') return count - 1;
	return null;
}

export function ProfileEditor({
	state,
	onDraftName,
	onSaveName,
	onRole,
	onRandomise,
	onUpload,
}: ProfileEditorProps) {
	const avatarLabel = React.useId();
	const nameId = React.useId();
	const nameNote = React.useId();
	const roleLabel = React.useId();
	const roles = React.useRef<HTMLDivElement>(null);
	const clearing = React.useRef(false);
	const {profile} = state;
	const role = profile?.role ?? null;
	// Clearing removes the focused clear button, so focus moves to the first role.
	React.useEffect(() => {
		if (!clearing.current) return;
		clearing.current = false;
		if (role === null)
			roles.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
	}, [role]);
	if (!profile)
		return state.error ? (
			<p className="settings-alert" role="alert">
				{state.error}
			</p>
		) : (
			<Loading className="settings-note">loading your profile…</Loading>
		);
	const name = state.draftName ?? profile.name ?? '';
	const unsaved =
		state.draftName !== null &&
		!state.nameProblem &&
		state.draftName.trim() !== (profile.name ?? '');
	const focusable = Math.max(
		profile.role ? PROFILE_ROLES.indexOf(profile.role) : 0,
		0,
	);
	return (
		<section className="profile-editor" aria-label="your profile">
			<div className="profile-row">
				<span className="profile-label" id={avatarLabel}>
					avatar
				</span>
				<div
					className="profile-field"
					role="group"
					aria-labelledby={avatarLabel}
				>
					<img
						className="profile-avatar"
						src={profile.avatar.url}
						alt={
							profile.avatar.kind === 'image'
								? 'your uploaded avatar'
								: 'your generated avatar'
						}
						width={42}
						height={42}
						draggable={false}
					/>
					<Button
						onClick={onUpload}
						aria-disabled={state.choosing || undefined}
					>
						<Icon name="upload" />
						upload image
					</Button>
					<Button onClick={onRandomise}>
						<Icon name="shuffle" />
						randomise
					</Button>
				</div>
			</div>
			<div className="profile-row profile-row--name">
				<label className="profile-label" htmlFor={nameId}>
					name
				</label>
				<form
					className="profile-field profile-name-form"
					noValidate
					onSubmit={event => {
						event.preventDefault();
						onSaveName();
					}}
				>
					<input
						id={nameId}
						className="settings-input profile-name"
						type="text"
						value={name}
						placeholder="your name"
						autoComplete="off"
						spellCheck={false}
						aria-invalid={state.nameProblem !== null}
						aria-describedby={
							state.nameProblem || unsaved ? nameNote : undefined
						}
						onChange={event => onDraftName(event.target.value)}
						onBlur={() => {
							if (state.draftName !== null) onSaveName();
						}}
					/>
					<div className="profile-name-feedback">
						{NAME_FEEDBACK.map(({message, className}) => (
							<p
								key={message}
								className={`${className} profile-name-sizer`}
								aria-hidden="true"
							>
								{message}
							</p>
						))}
						{state.nameProblem ? (
							<p id={nameNote} className="profile-name-problem" role="alert">
								{state.nameProblem}
							</p>
						) : (
							unsaved && (
								<p id={nameNote} className="settings-note">
									{UNSAVED_NOTE}
								</p>
							)
						)}
					</div>
				</form>
			</div>
			<div className="profile-row">
				<span className="profile-label" id={roleLabel}>
					role
				</span>
				<div className="profile-field">
					<div
						ref={roles}
						className="profile-roles"
						role="radiogroup"
						aria-labelledby={roleLabel}
					>
						{PROFILE_ROLES.map((role, index) => (
							<button
								key={role}
								type="button"
								role="radio"
								className="profile-role"
								aria-checked={profile.role === role}
								tabIndex={index === focusable ? 0 : -1}
								onClick={() => onRole(role)}
								onKeyDown={event => {
									const next = nextRole(event.key, index);
									if (next === null) return;
									event.preventDefault();
									const sibling =
										event.currentTarget.parentElement?.children[next];
									if (sibling instanceof HTMLElement) sibling.focus();
									onRole(PROFILE_ROLES[next]);
								}}
							>
								{role}
							</button>
						))}
					</div>
					{profile.role && (
						<Button
							aria-label="clear role"
							onClick={() => {
								clearing.current = true;
								onRole(null);
							}}
						>
							clear
						</Button>
					)}
				</div>
			</div>
			{state.error && (
				<p className="settings-alert" role="alert">
					{state.error}
				</p>
			)}
			<p className="settings-note">
				your profile stays on this device and is never sent anywhere.
			</p>
		</section>
	);
}

export function ProfileSettings() {
	const {state, controller} = useProfile();
	return (
		<ProfileEditor
			state={state}
			onDraftName={value => controller?.setDraftName(value)}
			onSaveName={() => void controller?.saveName()}
			onRole={role => void controller?.setRole(role)}
			onRandomise={() => void controller?.randomise()}
			onUpload={() => void controller?.chooseImage()}
		/>
	);
}
