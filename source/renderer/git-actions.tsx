import {GitBranch, GitCommitHorizontal, GitPullRequest} from 'lucide-react';
import * as React from 'react';
import {Icon} from '@/renderer/icons';
import {Button} from '@/renderer/ui';
import type {GitAction, Worktree} from '@/shared/git-actions';
import type {ReviewEntry, ReviewStatus} from '@/shared/review';

export function useGitAction() {
	const [busy, setBusy] = React.useState(false);
	const [message, setMessage] = React.useState('');
	const run = async (request: GitAction) => {
		if (busy) return;
		setBusy(true);
		setMessage('');
		try {
			const result = await window.desktop.gitAction(request);
			if (!result.ok) {
				setMessage(result.error.message);
				return;
			}
			setMessage(result.value.message);
			return result.value;
		} catch {
			setMessage('Git is unavailable. Try again.');
		} finally {
			setBusy(false);
		}
	};
	return {busy, message, run};
}

export function GitSelection({
	request,
	disabled,
}: {
	request: Extract<GitAction, {selectionId: string}>;
	disabled: boolean;
}) {
	const {busy, message, run} = useGitAction();
	const stage = request.action === 'stageSelection';
	return (
		<>
			<Button disabled={disabled || busy} onClick={() => void run(request)}>
				<Icon name={stage ? 'plus' : 'remove'} size={14} />
				{stage ? 'Stage selected lines' : 'Unstage selected lines'}
			</Button>
			{message && (
				<span className="files-hint" role="status">
					{message}
				</span>
			)}
		</>
	);
}

export function GitActions({
	projectId,
	status,
	selected,
}: {
	projectId: string;
	status: Extract<ReviewStatus, {available: true}>;
	selected?: ReviewEntry;
}) {
	const {busy, message, run} = useGitAction();
	const [open, setOpen] = React.useState(false);
	const panelId = React.useId();
	const [subject, setSubject] = React.useState('');
	const [branch, setBranch] = React.useState('');
	const [pull, setPull] = React.useState('');
	const [trees, setTrees] = React.useState<Worktree[]>();
	const staged = status.entries.filter(entry => entry.staged !== 'none').length;
	const act = async (request: GitAction) => {
		const result = await run(request);
		if (!result) return;
		if (request.action === 'list' || request.action === 'worktree')
			setTrees(result.worktrees);
		if (result.message === 'Done.' && request.action === 'commit')
			setSubject('');
	};
	return (
		<>
			<Button
				className="git-actions-toggle"
				aria-expanded={open}
				aria-controls={panelId}
				onClick={() => setOpen(!open)}
			>
				<GitBranch size={14} aria-hidden="true" />
				Git actions
				<Icon name="expand" size={14} />
			</Button>
			<div id={panelId} className="git-actions" hidden={!open}>
				<fieldset
					disabled={busy || !!status.turn?.running}
					aria-label="Git actions"
				>
					<section aria-label="Staging and commit">
						<h3>Staging and commit</h3>
						{selected ? (
							<div className="git-selected-file">
								<span title={selected.path}>
									<bdi>{selected.path}</bdi>
								</span>
								<Button
									aria-label="Stage entire file"
									title="Stage entire file"
									disabled={
										!!selected.oldPath ||
										(!selected.untracked && selected.unstaged === 'none')
									}
									onClick={() =>
										void act({projectId, action: 'stage', path: selected.path})
									}
								>
									<Icon name="plus" size={14} />
									Stage
								</Button>
								<Button
									aria-label="Unstage entire file"
									title="Unstage entire file"
									disabled={
										!!selected.oldPath ||
										!status.head ||
										selected.staged === 'none'
									}
									onClick={() =>
										void act({
											projectId,
											action: 'unstage',
											path: selected.path,
										})
									}
								>
									<Icon name="remove" size={14} />
									Unstage
								</Button>
							</div>
						) : (
							<p>Select a file to stage or unstage it.</p>
						)}
						<div>
							<input
								aria-label="Commit summary"
								placeholder="Commit summary"
								maxLength={200}
								value={subject}
								onChange={e => setSubject(e.target.value)}
							/>
							<Button
								disabled={!subject.trim() || !staged}
								onClick={() =>
									void act({
										projectId,
										action: 'commit',
										message: subject.trim(),
									})
								}
							>
								<GitCommitHorizontal size={14} aria-hidden="true" />
								Commit staged ({staged})
							</Button>
						</div>
					</section>
					<section aria-label="Branches and worktrees">
						<header>
							<h3>Branches and worktrees</h3>
							<span title={status.branch ?? 'Detached HEAD'}>
								{status.branch ?? 'Detached HEAD'}
							</span>
						</header>
						<div>
							<input
								aria-label="Branch name"
								placeholder="Branch name"
								maxLength={120}
								value={branch}
								onChange={e => setBranch(e.target.value)}
							/>
							<Button
								aria-label="Create branch"
								disabled={!branch.trim()}
								onClick={() =>
									void act({projectId, action: 'branch', branch: branch.trim()})
								}
							>
								Create
							</Button>
							<Button
								disabled={!branch.trim()}
								onClick={() =>
									void act({projectId, action: 'switch', branch: branch.trim()})
								}
							>
								Switch
							</Button>
						</div>
						<div>
							<Button
								disabled={!branch.trim()}
								onClick={() =>
									void act({
										projectId,
										action: 'worktree',
										branch: branch.trim(),
									})
								}
							>
								New worktree
							</Button>
							<Button onClick={() => void act({projectId, action: 'list'})}>
								List worktrees
							</Button>
						</div>
						{trees?.map(tree => (
							<p key={tree.path}>
								<strong>{tree.branch ?? 'Detached HEAD'}</strong> {tree.path}
							</p>
						))}
					</section>
					<section aria-label="GitHub">
						<h3>GitHub</h3>
						<div className="git-links">
							<Button
								aria-label="Copy git push command"
								title="Copy git push command"
								disabled={!status.branch}
								onClick={() => void act({projectId, action: 'copyPush'})}
							>
								<Icon name="copy" size={14} />
								Copy git push
							</Button>
							<Button
								aria-label="GitHub pull requests"
								onClick={() => void act({projectId, action: 'pulls'})}
							>
								<GitPullRequest size={14} aria-hidden="true" />
								Pull requests
							</Button>
							<Button
								disabled={!status.branch}
								aria-label="Compare on GitHub"
								title="Compare a branch already pushed to GitHub"
								onClick={() => void act({projectId, action: 'compare'})}
							>
								Compare
							</Button>
						</div>
						<div>
							<input
								aria-label="Pull request number"
								placeholder="Pull request number"
								inputMode="numeric"
								value={pull}
								maxLength={10}
								onChange={e => setPull(e.target.value)}
							/>
							<Button
								aria-label="View checks on GitHub"
								disabled={
									!/^[1-9][0-9]*$/u.test(pull) || Number(pull) > 2147483647
								}
								onClick={() =>
									void act({projectId, action: 'checks', number: Number(pull)})
								}
							>
								View checks
							</Button>
						</div>
					</section>
				</fieldset>
				<p role="status">
					{status.turn?.running
						? 'Wait for the current turn to finish.'
						: busy
							? 'Working…'
							: message}
				</p>
			</div>
		</>
	);
}
