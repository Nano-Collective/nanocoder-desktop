export function focusedInAnotherChat(target: HTMLElement | null) {
	const chat = document.activeElement?.closest(
		'.shell-chat-column, .side-chat',
	);
	return !!chat && !chat.contains(target);
}
