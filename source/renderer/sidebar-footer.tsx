import * as React from 'react';
import {Icon} from '@/renderer/icons';
import type {RuntimeSetup} from '@/renderer/runtime-setup';
import {Button} from '@/renderer/ui';

interface SidebarFooterProps {
	runtimeSetup?: RuntimeSetup | null;
	onRuntimeSetup?(): void;
	onOpenUsage?(opener: HTMLElement): void;
	onOpenSettings?(opener: HTMLElement): void;
}

export function SidebarFooter({
	runtimeSetup,
	onRuntimeSetup,
	onOpenUsage,
	onOpenSettings,
}: SidebarFooterProps): React.ReactElement {
	return (
		<div className="sidebar-footer">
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
