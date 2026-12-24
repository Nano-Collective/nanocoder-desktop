import * as React from 'react';
import {Icon} from '@/renderer/icons';

export type CopyText = (text: string) => Promise<boolean>;
export const CopyContext = React.createContext<CopyText | undefined>(undefined);

export function CopyButton({
	copy,
	text,
	label,
}: {
	copy: CopyText;
	text: string;
	label: 'text' | 'code' | 'input' | 'output' | 'content';
}) {
	const latest = React.useRef(0);
	const [confirmed, setConfirmed] = React.useState(0);
	React.useEffect(() => {
		if (!confirmed) return;
		const timer = window.setTimeout(() => setConfirmed(0), 1500);
		return () => window.clearTimeout(timer);
	}, [confirmed]);
	return (
		<button
			type="button"
			className={
				label === 'code' ? 'stream-copy stream-code-copy' : 'stream-copy'
			}
			aria-label={`copy ${label}`}
			title={confirmed ? undefined : `Copy ${label}`}
			onClick={async () => {
				const request = ++latest.current;
				const ok = await copy(text);
				if (request === latest.current) setConfirmed(ok ? request : 0);
			}}
		>
			<Icon name={confirmed ? 'check' : 'copy'} size={14} />
			<span className="sr-only" aria-live="polite">
				{confirmed ? 'Copied' : ''}
			</span>
		</button>
	);
}
