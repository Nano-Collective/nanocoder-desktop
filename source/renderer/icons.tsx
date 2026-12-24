import type {LucideIcon} from 'lucide-react';
import {
	Archive,
	ArrowDown,
	ArrowLeft,
	ArrowRight,
	ArrowUp,
	Check,
	ChevronDown,
	ChevronRight,
	ChevronsUpDown,
	CircleUserRound,
	Command,
	Copy,
	CornerDownLeft,
	Cpu,
	createLucideIcon,
	Ellipsis,
	FileText,
	Folder,
	FolderGit2,
	FolderOpen,
	FolderPlus,
	FolderTree,
	GitPullRequestArrow,
	Globe,
	Import,
	Info,
	Keyboard,
	ListChecks,
	MessagesSquare,
	Minus,
	Palette,
	PanelLeft,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRight,
	Pencil,
	Pin,
	PinOff,
	Plus,
	RotateCw,
	Search,
	Settings,
	ShieldCheck,
	Shuffle,
	SlidersHorizontal,
	SquareTerminal,
	Sun,
	Trash2,
	Upload,
	X,
} from 'lucide-react';
import * as React from 'react';

// Pixel details on the same 24-unit grid as the rest of the Lucide set.
const tint = {fill: 'currentColor', fillOpacity: '0.16'};
const newThread = createLucideIcon('ThreadPen', [
	[
		'path',
		{
			d: 'M13 3H7a4 4 0 0 0-4 4v10a4 4 0 0 0 4 4h10a4 4 0 0 0 4-4v-6',
			key: 'paper',
			...tint,
		},
	],
	['path', {d: 'm10 11 8-8a2.12 2.12 0 0 1 3 3l-8 8-4 1z', key: 'pen'}],
	['path', {d: 'm16 5 3 3', key: 'cap'}],
]);
const thread = createLucideIcon('PixelThread', [
	[
		'path',
		{
			d: 'M7 4h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5H9l-5 3v-4a5 5 0 0 1-2-4V9a5 5 0 0 1 5-5Z',
			key: 'bubble',
			...tint,
		},
	],
	[
		'path',
		{
			d: 'M7 10h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2z',
			key: 'dots',
			fill: 'currentColor',
			stroke: 'none',
		},
	],
]);
const usage = createLucideIcon('UsageBars', [
	['rect', {x: 3, y: 13, width: 4, height: 8, rx: 1.2, key: 'low', ...tint}],
	['rect', {x: 10, y: 4, width: 4, height: 17, rx: 1.2, key: 'high', ...tint}],
	['rect', {x: 17, y: 9, width: 4, height: 12, rx: 1.2, key: 'mid', ...tint}],
]);
const model = createLucideIcon('ModelStack', [
	['path', {d: 'm12 2 10 5-10 5L2 7z', key: 'plane', ...tint}],
	['path', {d: 'm2 12 10 5 10-5M2 17l10 5 10-5', key: 'stack'}],
]);

export const icons = {
	archive: Archive,
	usage,
	commands: Command,
	profileMenu: ChevronsUpDown,
	project: FolderGit2,
	threads: MessagesSquare,
	sidebarClose: PanelLeftClose,
	sidebarOpen: PanelLeftOpen,
	appearance: Palette,
	mode: ShieldCheck,
	model,
	manage: SlidersHorizontal,
	plan: ListChecks,
	back: ArrowLeft,
	browser: Globe,
	close: X,
	copy: Copy,
	check: Check,
	collapse: ChevronDown,
	latest: ArrowDown,
	expand: ChevronRight,
	enter: CornerDownLeft,
	file: FileText,
	folder: Folder,
	folderAdd: FolderPlus,
	files: FolderTree,
	forward: ArrowRight,
	import: Import,
	info: Info,
	keyboard: Keyboard,
	more: Ellipsis,
	newThread,
	folderOpen: FolderOpen,
	pin: Pin,
	unpin: PinOff,
	rename: Pencil,
	review: GitPullRequestArrow,
	remove: Minus,
	delete: Trash2,
	plus: Plus,
	reload: RotateCw,
	runtime: Cpu,
	search: Search,
	send: ArrowUp,
	settings: Settings,
	profile: CircleUserRound,
	shuffle: Shuffle,
	upload: Upload,
	thread,
	terminal: SquareTerminal,
	sidebar: PanelLeft,
	workbench: PanelRight,
	sun: Sun,
} satisfies Record<string, LucideIcon>;

export function Icon({
	name,
	size = 16,
}: {
	name: keyof typeof icons;
	size?: number;
}) {
	return React.createElement(icons[name], {
		className: 'ui-icon',
		size,
		strokeWidth: 1.75,
		'aria-hidden': true,
		focusable: false,
	});
}
