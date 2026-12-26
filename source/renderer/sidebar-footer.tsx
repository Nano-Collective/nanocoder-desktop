import {ChartNoAxesColumn, ChevronDown} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {ProfileActivity} from '@/renderer/profile-activity';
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
}: {
	profile: LocalProfile;
	onOpen(opener: HTMLElement): void;
}): React.ReactElement {
	const name = profile.name ?? 'your profile';
	const [open, setOpen] = React.useState(false);
	const menu = React.useRef<HTMLDivElement>(null);
	const trigger = React.useRef<HTMLButtonElement>(null);
	const id = React.useId();
	React.useEffect(() => {
		const button = trigger.current;
		if (!open || !button) return;
		const observer = new ResizeObserver(() => {
			if (!button.checkVisibility()) menu.current?.hidePopover();
		});
		observer.observe(button);
		return () => observer.disconnect();
	}, [open]);
	function edit() {
		menu.current?.hidePopover();
		if (trigger.current) onOpen(trigger.current);
	}
	return (
		<>
			<button
				type="button"
				className="footer-profile"
				ref={trigger}
				aria-label={`${name}, profile activity`}
				aria-haspopup="dialog"
				title="Profile activity"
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
				aria-label="Profile activity"
				className="profile-popover"
				id={id}
				ref={menu}
				popover="auto"
				onToggle={event => setOpen(event.newState === 'open')}
			>
				{open && (
					<ProfileActivity
						name={name}
						avatar={profile.avatar.url}
						onEdit={edit}
					/>
				)}
			</div>
		</>
	);
}
