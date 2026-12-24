import * as React from 'react';
import {Icon} from '@/renderer/icons';
import type {ProfileState} from '@/renderer/profile-controller';
import {Button, Loading} from '@/renderer/ui';
import {useProfile} from '@/renderer/use-profile';
import {
	type AvatarPreview,
	PROFILE_NAME_PROBLEMS,
	PROFILE_ROLES,
	type ProfileAvatar,
	type ProfilePatch,
	type ProfileRole,
	profileNameProblem,
} from '@/shared/profile';

export interface ProfileEditorProps {
	state: ProfileState;
	onDraftName: (value: string) => void;
	onValidateName: () => void;
	onSave: () => void;
	onDiscard: () => void;
	dirty: boolean;
	saving: boolean;
	saved: boolean;
	onRole: (role: ProfileRole | null) => void;
	onRandomise: () => void;
	onUpload: () => void;
}

const UNSAVED_NOTE = 'Unsaved changes';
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

export function ClearRoleButton({
	disabled,
	onClick,
}: {
	disabled: boolean;
	onClick(): void;
}) {
	return (
		<Button
			className="profile-clear-role"
			aria-label="clear role"
			title="Clear role"
			disabled={disabled}
			onClick={onClick}
		>
			<Icon name="close" size={16} />
		</Button>
	);
}

export function ProfileEditor({
	state,
	onDraftName,
	onValidateName,
	onSave,
	onDiscard,
	dirty,
	saving,
	saved,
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
	const busy = saving || state.choosing;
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
						onClick={busy ? undefined : onUpload}
						aria-disabled={busy || undefined}
					>
						<Icon name="upload" />
						upload image
					</Button>
					<Button
						onClick={busy ? undefined : onRandomise}
						aria-disabled={busy || undefined}
					>
						<Icon name="shuffle" />
						randomise
					</Button>
				</div>
			</div>
			<div className="profile-row profile-row--name">
				<label className="profile-label" htmlFor={nameId}>
					name
				</label>
				<div className="profile-field profile-name-form">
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
						readOnly={saving}
						onBlur={onValidateName}
						onKeyDown={event => {
							if (event.key === 'Enter' && !event.nativeEvent.isComposing)
								onValidateName();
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
				</div>
			</div>
			<div className="profile-row">
				<span className="profile-label" id={roleLabel}>
					role
				</span>
				<div className="profile-role-field">
					<div
						ref={roles}
						className="ui-segments"
						role="radiogroup"
						aria-labelledby={roleLabel}
					>
						{PROFILE_ROLES.map((role, index) => (
							<button
								key={role}
								type="button"
								role="radio"
								disabled={saving}
								className="ui-segment"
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
						<ClearRoleButton
							disabled={saving}
							onClick={() => {
								clearing.current = true;
								onRole(null);
							}}
						/>
					)}
				</div>
			</div>
			{state.error && (
				<p className="settings-alert" role="alert">
					{state.error}
				</p>
			)}
			<footer className="profile-actions">
				<p className="settings-note">
					your profile stays on this device and is never sent anywhere.
				</p>
				<div className="profile-buttons">
					<span role="status" className="settings-note">
						{saved ? 'Saved' : ''}
					</span>
					{dirty && (
						<Button disabled={busy} onClick={onDiscard}>
							Discard
						</Button>
					)}
					<Button
						className="profile-save"
						disabled={!dirty || busy || !!state.nameProblem}
						onClick={onSave}
					>
						{saving ? 'Saving…' : 'Save changes'}
					</Button>
				</div>
			</footer>
		</section>
	);
}

export function ProfileSettings() {
	const {state, controller} = useProfile();
	const {profile} = state;
	const [name, setName] = React.useState<string | null>(null);
	const [role, setRole] = React.useState<ProfileRole | null>();
	const [avatar, setAvatar] = React.useState<AvatarPreview | null>(null);
	const [nameProblem, setNameProblem] = React.useState<string | null>(null);
	const [error, setError] = React.useState<string | null>(null);
	const [choosing, setChoosing] = React.useState(false);
	const [saving, setSaving] = React.useState(false);
	const [saved, setSaved] = React.useState(false);
	const mounted = React.useRef(false);
	React.useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	React.useEffect(
		() => () => {
			if (avatar) void window.desktop.profile.discardAvatarPreview(avatar.id);
		},
		[avatar],
	);

	const patch: ProfilePatch = {};
	if (
		name !== null &&
		(name.trim() !== (profile?.name ?? '') || (name.length > 0 && !name.trim()))
	)
		patch.name = name.trim();
	if (role !== undefined && role !== profile?.role) patch.role = role;
	if (avatar) patch.avatarPreviewId = avatar.id;
	const dirty = Object.keys(patch).length > 0;
	const validateName = () => {
		const problem =
			patch.name === undefined ? null : profileNameProblem(patch.name);
		setNameProblem(problem);
		return !problem;
	};
	const reset = (saved: boolean) => {
		setName(null);
		setRole(undefined);
		setAvatar(null);
		setNameProblem(null);
		setError(null);
		setSaved(saved);
	};
	const preview = async (kind: ProfileAvatar['kind']) => {
		if (choosing || saving) return;
		setChoosing(true);
		setError(null);
		setSaved(false);
		try {
			const result = await window.desktop.profile.previewAvatar(kind);
			if (!result.ok) setError(result.error.message);
			else if (result.value) {
				if (mounted.current) setAvatar(result.value);
				else void window.desktop.profile.discardAvatarPreview(result.value.id);
			}
		} catch {
			setError('Could not preview the avatar. Try again.');
		} finally {
			setChoosing(false);
		}
	};
	const save = async () => {
		if (!controller || saving || choosing || !dirty || !validateName()) return;
		setSaving(true);
		setError(null);
		try {
			const problem = await controller.saveSettings(patch);
			if (problem) setError(problem);
			else reset(true);
		} catch {
			setError('Could not save the profile. Try again.');
		} finally {
			setSaving(false);
		}
	};
	return (
		<ProfileEditor
			state={{
				profile: profile && {
					...profile,
					role: role === undefined ? profile.role : role,
					avatar: avatar?.avatar ?? profile.avatar,
				},
				draftName: name,
				nameProblem,
				choosing,
				error: error ?? state.error,
			}}
			onDraftName={value => {
				setName(value);
				setNameProblem(null);
				setSaved(false);
			}}
			onValidateName={validateName}
			onSave={() => void save()}
			onDiscard={() => reset(false)}
			onRole={value => {
				setRole(value);
				setSaved(false);
			}}
			onRandomise={() => void preview('generated')}
			onUpload={() => void preview('image')}
			dirty={dirty}
			saving={saving}
			saved={saved}
		/>
	);
}
