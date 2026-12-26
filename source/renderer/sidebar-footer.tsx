import {ChartNoAxesColumn, ChevronDown} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import type {RuntimeSetup} from '@/renderer/runtime-setup';
import {Button} from '@/renderer/ui';
import type {LocalProfile} from '@/shared/profile';

interface SidebarFooterProps {
	profile?: LocalProfile | null;
	onToggleTheme?(): void;
	light?: boolean;
	onOpenProfile?(opener: HTMLElement): void;
	runtimeSetup?: RuntimeSetup | null;
	onRuntimeSetup?(): void;
	onOpenUsage?(opener: HTMLElement): void;
	onOpenSettings?(opener: HTMLElement): void;
}

export function SidebarFooter({
	profile,
	onToggleTheme,
	light,
	onOpenProfile,
	runtimeSetup,
	onRuntimeSetup,
	onOpenUsage,
	onOpenSettings,
}: SidebarFooterProps): React.ReactElement {
	return (
		<div className="sidebar-footer">
			{profile && onOpenProfile && (
				<ProfileRow
					profile={profile}
					onOpen={onOpenProfile}
					onToggleTheme={onToggleTheme}
					light={light}
					usage={onOpenUsage}
					settings={onOpenSettings}
				/>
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
						<ChartNoAxesColumn size={17} aria-hidden />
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
	usage,
	settings,
	onToggleTheme,
	light,
}: {
	profile: LocalProfile;
	usage?: SidebarFooterProps['onOpenUsage'];
	settings?: SidebarFooterProps['onOpenSettings'];
	onToggleTheme?(): void;
	light?: boolean;
	onOpen(opener: HTMLElement): void;
}): React.ReactElement {
	const name = profile.name ?? 'your profile';
	const menu = React.useRef<HTMLDivElement>(null);
	const trigger = React.useRef<HTMLButtonElement>(null);
	const id = React.useId();
	function launch(action?: (opener: HTMLElement) => void) {
		menu.current?.hidePopover();
		if (trigger.current) action?.(trigger.current);
	}
	return (
		<>
			<button
				type="button"
				className="footer-profile"
				ref={trigger}
				aria-label={[name, profile.role, 'profile settings']
					.filter(Boolean)
					.join(', ')}
				aria-haspopup="dialog"
				title="Profile settings"
				popoverTarget={id}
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
				</span>
				<ChevronDown size={13} aria-hidden />
			</button>
			<div
				role="dialog"
				aria-label="Profile menu"
				className="profile-popover"
				id={id}
				ref={menu}
				popover="auto"
				onToggle={event => {
					if (event.newState === 'open')
						event.currentTarget
							.querySelector('button')
							?.focus({preventScroll: true});
				}}
			>
				<strong>{name}</strong>
				{profile.role && (
					<span className="footer-profile-role">{profile.role}</span>
				)}
				<button type="button" onClick={() => launch(onOpen)}>
					<Icon name="profile" />
					Edit profile
				</button>
				{usage && (
					<button type="button" onClick={() => launch(usage)}>
						<Icon name="usage" />
						Usage and stats
					</button>
				)}
				{settings && (
					<button type="button" onClick={() => launch(settings)}>
						<Icon name="settings" />
						Settings
					</button>
				)}
				{onToggleTheme && (
					<button type="button" onClick={() => launch(onToggleTheme)}>
						<Icon name="appearance" />
						Switch to {light ? 'dark' : 'light'} theme
					</button>
				)}
			</div>
		</>
	);
}
