import {useState} from 'react';
import {Icon} from '@/renderer/icons';
import {SidebarUndo} from '@/renderer/recent-projects';
import {compactAge} from '@/renderer/thread-rail-model';
import {Button} from '@/renderer/ui';
import type {SidebarThreads} from '@/renderer/use-sidebar-threads';

export function AutoSettle({sidebar}: {sidebar: SidebarThreads}) {
	const {rule, projects, names, now} = sidebar;
	const [enabled, setEnabled] = useState(rule.enabled);
	const [input, setInput] = useState(String(rule.days));
	const [excluded, setExcluded] = useState(rule.excluded);
	const [saved, setSaved] = useState(false);
	const days = Number(input);
	const valid = Number.isInteger(days) && days >= 1 && days <= 90;
	const included = projects.some(p => !excluded.includes(p.id));
	const dirty =
		enabled !== rule.enabled ||
		days !== rule.days ||
		excluded !== rule.excluded;
	const draft = {enabled, days: valid ? days : rule.days, excluded};
	const preview = valid && included ? sidebar.preview(draft) : [];
	const count = preview.length;
	const label = `${count} ${count === 1 ? 'thread' : 'threads'}`;
	return (
		<section
			className="settings-preference auto-settle"
			aria-label="Auto-settle"
		>
			<div className="settings-section-heading">
				<h4>Auto-settle inactive threads</h4>
				<label className="settings-check">
					<input
						type="checkbox"
						aria-label="Auto-settle inactive threads"
						checked={enabled}
						onChange={event => setEnabled(event.target.checked)}
					/>
					{enabled ? 'On' : 'Off'}
				</label>
			</div>
			<p className="settings-note">
				{enabled
					? 'Move quiet threads to Settled on startup, when you return to the app and every hour. They stay searchable and return when opened or active. History and retention are unchanged.'
					: 'Settled chats stay searchable. They aren’t archived.'}
			</p>
			{enabled && (
				<>
					<div className="settle-rule">
						<strong>Inactive for more than</strong>
						<div className="settle-days">
							{[3, 7, 14, 30].map(value => (
								<button
									type="button"
									key={value}
									aria-pressed={days === value}
									onClick={() => setInput(String(value))}
								>
									{value} days
								</button>
							))}
							<label>
								<input
									className="settings-input"
									type="number"
									min={1}
									max={90}
									step={1}
									aria-label="Custom inactivity in days"
									aria-invalid={!valid}
									value={input}
									onChange={event => setInput(event.target.value)}
								/>{' '}
								days
							</label>
						</div>
						{!valid && (
							<p className="settings-alert" role="alert">
								Enter a whole number from 1 to 90.
							</p>
						)}
						<strong>Apply to</strong>
						<div className="settle-projects">
							{projects.map(project => (
								<label
									className="settings-check"
									key={project.id}
									title={
										project.scope === 'project'
											? project.canonicalRoot
											: undefined
									}
								>
									<input
										type="checkbox"
										checked={!excluded.includes(project.id)}
										onChange={e =>
											setExcluded(
												e.target.checked
													? excluded.filter(id => id !== project.id)
													: [...excluded, project.id],
											)
										}
									/>
									{project.displayName}
								</label>
							))}
						</div>
						{!included && (
							<p className="settings-alert" role="alert">
								Select at least one workspace.
							</p>
						)}
					</div>
					<div className="settle-preview">
						<strong role="status">
							{!sidebar.available
								? 'Preview unavailable until thread and retention checks finish.'
								: !valid || !included
									? 'Complete the rule to preview.'
									: count
										? `${label} would move to Settled`
										: 'No threads match this rule.'}
						</strong>
						{count > 0 && (
							<ul>
								{preview.map(({thread}) => (
									<li key={thread.id}>
										<Icon name="check" size={14} />
										<span title={thread.title}>{thread.title}</span>
										<small>
											{names.get(thread.projectId)} ·{' '}
											{compactAge(thread.lastActivityAt, now)}
										</small>
									</li>
								))}
							</ul>
						)}
						<p className="settings-note">
							Open, pinned, unread, unfinished and at-risk threads stay put.
							Choose Never auto-settle from a thread’s menu to keep it active.
						</p>
					</div>
				</>
			)}
			{(dirty || enabled || saved) && (
				<div className="settle-actions">
					{saved && !dirty && (
						<span className="settings-note" role="status">
							{sidebar.temporary
								? 'Saved for this window only.'
								: 'Rule saved.'}
						</span>
					)}
					{enabled && !dirty && count > 0 && (
						<Button onClick={() => sidebar.move(preview)}>
							Settle {label} now
						</Button>
					)}
					<Button
						disabled={!dirty || (enabled && (!included || !valid))}
						onClick={() => {
							sidebar.save(draft);
							setInput(String(draft.days));
							setSaved(true);
						}}
					>
						Save rule
					</Button>
				</div>
			)}
			<SidebarUndo sidebar={sidebar} />
		</section>
	);
}
