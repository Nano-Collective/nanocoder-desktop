import * as React from 'react';
import {Icon} from '@/renderer/icons';
import type {RuntimeSetup} from '@/renderer/runtime-setup';
import {Button} from '@/renderer/ui';
import type {LocalProfile} from '@/shared/profile';

interface SidebarFooterProps {
	profile?: LocalProfile | null;
	onOpenProfile?(opener: HTMLElement): void;
	runtimeSetup?: RuntimeSetup | null;
	onRuntimeSetup?(): void;
	onOpenUsage?(opener: HTMLElement): void;
	onOpenSettings?(opener: HTMLElement): void;
}

export function SidebarFooter({
	profile,
	onOpenProfile,
	runtimeSetup,
	onRuntimeSetup,
	onOpenUsage,
	onOpenSettings,
}: SidebarFooterProps): React.ReactElement {
	return (
		<div className="sidebar-footer">
			{profile && onOpenProfile && (
				<ProfileRow profile={profile} onOpen={onOpenProfile} />
			)}
			<div className="footer-navigation">
				{onOpenUsage && (
					<Button
						className="footer-icon-button"
						aria-label="usage and stats"
						aria-haspopup="dialog"
						title="Usage and stats"
						onClick={event => onOpenUsage?.(event.currentTarget)}
					>
						<Icon name="usage" /> Usage
					</Button>
				)}
				{onOpenSettings && (
					<Button
						className="footer-icon-button"
						aria-label="settings"
						aria-haspopup="dialog"
						title="Settings"
						onClick={event => onOpenSettings?.(event.currentTarget)}
					>
						<Icon name="settings" />
					</Button>
				)}
			</div>
			{runtimeSetup && (
				<div className="footer-alert">
					<p role="alert">{runtimeSetup.reason}</p>
					{onRuntimeSetup && (
						<Button
							className="footer-text-button"
							aria-haspopup="dialog"
							onClick={onRuntimeSetup}
						>
							{runtimeSetup.label}
						</Button>
					)}
				</div>
			)}
		</div>
	);
}

function ProfileRow({
	profile,
	onOpen,
}: {
	profile: LocalProfile;
	onOpen(opener: HTMLElement): void;
}): React.ReactElement {
	const name = profile.name ?? 'your profile';
	return (
		<button
			type="button"
			className="footer-profile"
			aria-label={[name, profile.role, 'profile settings']
				.filter(Boolean)
				.join(', ')}
			aria-haspopup="dialog"
			title="Profile settings"
			onClick={event => onOpen(event.currentTarget)}
		>
			<img
				className="footer-profile-avatar"
				src={profile.avatar.url}
				alt=""
				width={26}
				height={26}
				draggable={false}
			/>
			<span className="footer-profile-copy">
				<span className="footer-profile-name">{name}</span>
				{profile.role && (
					<span className="footer-profile-role">{profile.role}</span>
				)}
			</span>
		</button>
	);
}
