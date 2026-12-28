import * as React from 'react';

const marks = new Map(
	Object.entries({
		ollama: 'ollama.svg',
		'llama-cpp': 'llama.svg',
		'mlx-server': 'mlx.png',
		'rapid-mlx': 'rapid-mlx.png',
		lmstudio: 'lmstudio.svg',
		'lm-studio': 'lmstudio.svg',
		google: 'gemini-color.svg',
		'google-gemini': 'gemini-color.svg',
		gemini: 'gemini-color.svg',
		openrouter: 'openrouter-color.svg',
		requesty: 'requesty.png',
		runcrate: 'runcrate.png',
		openai: 'openai.svg',
		chatgpt: 'openai.svg',
		anthropic: 'anthropic.svg',
		mistral: 'mistral-color.svg',
		'mistral-ai': 'mistral-color.svg',
		groq: 'groq.svg',
		'z-ai': 'zai.svg',
		'z-ai-coding': 'zai.svg',
		'github-models': 'github.svg',
		'github-copilot': 'githubcopilot.svg',
		'kimi-code': 'kimi-color.svg',
		'minimax-coding': 'minimax-color.svg',
		thesean: 'thesean.png',
		poe: 'poe-color.svg',
		'atlas-cloud': 'atlascloud.svg',
		'gmi-cloud': 'gmicloud.svg',
		popnow: 'popnow.png',
		cloudgpu: 'cloudgpu.svg',
		together: 'together-color.svg',
	}),
);

export function ProviderLogo({id: name}: {id: string}): React.ReactElement {
	const id = name
		.trim()
		.toLowerCase()
		.replace(/[\s.]+/gu, '-');
	if (id === 'opencode' || id === 'opencode-zen' || id === 'opencode-go')
		return (
			<svg
				className="provider-logo provider-opencode"
				aria-hidden="true"
				width="17"
				height="17"
				viewBox="0 0 20 20"
				fill="currentColor"
			>
				<path fill="var(--opencode-inset)" d="M6 8h8v8H6z" />
				<path d="M2 0h16v20H2zM6 4v12h8V4Z" fillRule="evenodd" />
			</svg>
		);
	const file = id.startsWith('chatgpt-') ? 'openai.svg' : marks.get(id);
	if (!file)
		return (
			<svg
				className="provider-logo provider-custom"
				aria-hidden="true"
				width="17"
				height="17"
				viewBox="0 0 20 20"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.55"
				strokeLinejoin="round"
			>
				<path d="M10 1.4 17.6 5.7 17.6 14.3 10 18.6 2.4 14.3 2.4 5.7Z" />
				<path d="m2.5 5.8 7.5 4.3 7.5-4.3M10 10v8.6" />
				<path
					fill="currentColor"
					stroke="none"
					opacity=".27"
					d="M10 1.4 17.6 5.7 10 10 2.4 5.7Z"
				/>
			</svg>
		);
	const monochrome =
		file.endsWith('.svg') && !file.includes('-color') && id !== 'cloudgpu';
	return (
		<img
			className="provider-logo"
			data-monochrome={monochrome}
			src={new URL(`./assets/providers/${file}`, import.meta.url).href}
			width={17}
			height={17}
			alt=""
		/>
	);
}
