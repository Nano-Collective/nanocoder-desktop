import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {Button} from '@/renderer/ui';

interface SidebarFooterProps {
	runtimeError?: string;
	onCheckRuntime?(): void;
	onOpenShortcuts?(opener: HTMLElement): void;
	onOpenSettings?(opener: HTMLElement): void;
}

export function SidebarFooter({
	runtimeError,
	onCheckRuntime,
	onOpenShortcuts,
	onOpenSettings,
}: SidebarFooterProps): React.ReactElement {
	return (
		<div className="sidebar-footer">
			<div className="footer-navigation">
				{onOpenShortcuts && (
					<Button
						className="footer-icon-button"
						aria-label="keyboard shortcuts"
						aria-haspopup="dialog"
						title="keyboard shortcuts"
						onClick={event => onOpenShortcuts?.(event.currentTarget)}
					>
						<Icon name="keyboard" /> Shortcuts
					</Button>
				)}
				{onOpenSettings && (
					<Button
						className="footer-icon-button"
						aria-label="settings"
						aria-haspopup="dialog"
						title="settings"
						onClick={event => onOpenSettings?.(event.currentTarget)}
					>
						<Icon name="settings" /> Settings
					</Button>
				)}
			</div>
			{runtimeError && (
				<div className="footer-alert">
					<p role="alert">{runtimeError}</p>
					{onCheckRuntime && (
						<Button className="footer-text-button" onClick={onCheckRuntime}>
							check again
						</Button>
					)}
				</div>
			)}
		</div>
	);
}
