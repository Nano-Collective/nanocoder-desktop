export interface FollowState {
	key: string;
	following: boolean;
}

export type FollowEvent =
	| {type: 'thread'; key: string}
	| {type: 'scroll'; atBottom: boolean}
	| {type: 'latest'};

export function initialFollowState(key: string): FollowState {
	return {key, following: true};
}

export function reduceFollow(
	state: FollowState,
	event: FollowEvent,
): FollowState {
	switch (event.type) {
		case 'thread':
			return initialFollowState(event.key);
		case 'scroll':
			return state.following === event.atBottom
				? state
				: {...state, following: event.atBottom};
		case 'latest':
			return state.following ? state : {...state, following: true};
	}
}

export function followWorkDisclosure(
	target: EventTarget,
	scroller: HTMLElement,
	follow: (atBottom: boolean) => void,
) {
	if (!(target instanceof Element)) return;
	const summary = target.closest('.stream-work summary');
	if (!summary) return;
	// Native disclosure changes the content height before the next resize callback.
	follow(false);
	requestAnimationFrame(() => {
		if (scroller.contains(summary))
			follow(
				scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2,
			);
	});
}
