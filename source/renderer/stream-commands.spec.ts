import test from 'ava';
import {suggestedCommands} from '@/renderer/stream-commands';

const commands = [
	{name: 'review', description: 'review changes', inputHint: 'focus'},
	{name: 'reset', description: 'reset context'},
];

test('slash suggestions come only from advertised names and clear with the command snapshot (CHAT-20)', t => {
	t.deepEqual(suggestedCommands(commands, '/re'), commands);
	t.deepEqual(suggestedCommands(commands, '/review'), [commands[0]]);
	t.deepEqual(suggestedCommands(commands, '/help'), []);
	t.deepEqual(suggestedCommands([], '/re'), []);
	t.deepEqual(suggestedCommands(commands, 'review'), []);
	t.deepEqual(suggestedCommands(commands, '/review focus'), []);
});
