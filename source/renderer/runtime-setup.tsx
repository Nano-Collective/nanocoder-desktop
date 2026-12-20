import * as React from 'react';
import type {AppInfo, IpcResult, NanocoderRuntime} from '@/shared/ipc';

export interface RuntimeSetup {
	label: 'set up Nanocoder' | 'repair bundled runtime';
	reason: string;
	packaged: boolean;
}

export function runtimeSetup(
	runtime: IpcResult<NanocoderRuntime> | null,
	build: Pick<AppInfo, 'isPackaged'> | null | undefined,
): RuntimeSetup | null {
	if (!runtime || runtime.ok || !build) return null;
	return {
		label: build.isPackaged ? 'repair bundled runtime' : 'set up Nanocoder',
		reason: runtime.error.message,
		packaged: build.isPackaged,
	};
}

// A packaged app runs the Nanocoder and Node.js it ships and never searches PATH.
export function RuntimeSetupSteps({
	packaged,
}: {
	packaged: boolean;
}): React.ReactElement {
	if (packaged)
		return (
			<ul className="runtime-setup-steps">
				<li>
					reinstall Nanocoder Desktop to restore the Nanocoder and Node.js it
					ships.
				</li>
				<li>
					if <code>NANOCODER_DESKTOP_CLI</code> or{' '}
					<code>NANOCODER_DESKTOP_NODE</code> is set, point it at a working copy
					or remove it, then restart Nanocoder Desktop.
				</li>
			</ul>
		);
	return (
		<ul className="runtime-setup-steps">
			<li>
				install Nanocoder with{' '}
				<code>npm install -g @nanocollective/nanocoder</code> so{' '}
				<code>nanocoder</code> and <code>node</code> are on PATH, then check
				again.
			</li>
			<li>
				or set <code>NANOCODER_DESKTOP_CLI</code> to the absolute path of a
				Nanocoder <code>dist/cli.js</code> and{' '}
				<code>NANOCODER_DESKTOP_NODE</code> to a Node.js binary, then restart
				Nanocoder Desktop.
			</li>
		</ul>
	);
}
