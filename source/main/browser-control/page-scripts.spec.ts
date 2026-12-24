import {runInNewContext} from 'node:vm';
import test from 'ava';
import {pageCall} from '@/main/browser-control/page-scripts';

test('agent values reach a page script only as JSON data, never as code (SEC-13)', t => {
	const hostile = {
		selector: '"]);globalThis.ran=true;//',
		text: '</script><script>globalThis.ran=true</script>  ${x}`',
	};
	const sandbox: {ran?: boolean} = {};
	const result = runInNewContext(pageCall('(args) => args', hostile), sandbox);
	t.deepEqual(result, hostile);
	t.is(sandbox.ran, undefined);
});
