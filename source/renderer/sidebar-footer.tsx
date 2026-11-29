import * as React from 'react';
import {Icon} from '@/renderer/icons';
import type {AcpBadge} from '@/renderer/supervisor-state';
import {Button} from '@/renderer/ui';

export type FooterAcpState = AcpBadge | {status: 'acp-starting'} | null;

interface SidebarFooterProps {
	acp: FooterAcpState;
	runtimeError?: string;
	onCheckRuntime?(): void;
	onOpenRuntime?(opener: HTMLElement): void;
	onOpenShortcuts?(opener: HTMLElement): void;
	onOpenSettings?(opener: HTMLElement): void;
}

function acpLine(acp: FooterAcpState): {
	tone: 'success' | 'error' | 'muted';
	glyph: string;
	text: string;
} {
	if (acp?.status === 'acp-ready')
		return {tone: 'success', glyph: '✓', text: 'acp · ready'};
	if (acp?.status === 'acp-exited')
		return {
			tone: 'error',
			glyph: '×',
			text: `acp · exited${acp.exitCode === undefined ? '' : ` (${acp.exitCode})`}`,
		};
	if (acp?.status === 'acp-starting')
		return {tone: 'muted', glyph: '○', text: 'acp · starting'};
	return {tone: 'muted', glyph: '○', text: 'acp · not started'};
}

export function SidebarFooter({
	acp,
	runtimeError,
	onCheckRuntime,
	onOpenRuntime,
	onOpenShortcuts,
	onOpenSettings,
}: SidebarFooterProps): React.ReactElement {
	const line = acpLine(acp);
	return (
		<div className="sidebar-footer">
			<div className="footer-runtime">
				{onOpenRuntime && (
					<Button
						className={`footer-icon-button footer-acp--${line.tone}`}
						aria-label="runtime details"
						aria-haspopup="dialog"
						title={`Runtime details · ${line.text}`}
						onClick={event => onOpenRuntime?.(event.currentTarget)}
					>
						<Icon name="info" />
						<span className="overlay-sr-only">
							<span aria-hidden="true">{line.glyph} </span>
							{line.text}
						</span>
					</Button>
				)}
				{onOpenShortcuts && (
					<Button
						className="footer-icon-button"
						aria-label="keyboard shortcuts"
						aria-haspopup="dialog"
						title="keyboard shortcuts"
						onClick={event => onOpenShortcuts?.(event.currentTarget)}
					>
						<Icon name="keyboard" />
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
						<Icon name="settings" />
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
