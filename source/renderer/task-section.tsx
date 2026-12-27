import {ChevronRight, type LucideIcon} from 'lucide-react';
import * as React from 'react';

export function TaskSection({
	title,
	value,
	icon: Icon,
	children,
	onToggle,
}: {
	title: React.ReactNode;
	value?: React.ReactNode;
	icon: LucideIcon;
	children: React.ReactNode;
	onToggle?: (open: boolean) => void;
}) {
	return (
		<details
			className="task-section"
			name="thread-detail"
			onToggle={event => {
				const section = event.currentTarget;
				onToggle?.(section.open);
				if (section.open) section.scrollIntoView({block: 'nearest'});
			}}
		>
			<summary>
				<Icon size={16} aria-hidden="true" />
				<span>{title}</span>
				{value != null && <span className="thread-details-count">{value}</span>}
				<ChevronRight size={14} aria-hidden="true" />
			</summary>
			<div className="task-content">{children}</div>
		</details>
	);
}
