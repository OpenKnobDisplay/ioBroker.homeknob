import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMANDS, HELP } from './help';

/** The commands of the switch in `onMessage` of src/main.ts */
function commandsOfMain(): string[] {
	const source = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
	const start = source.indexOf('private onMessage(');
	const end = source.indexOf('\n\t}', start);
	return [...source.slice(start, end).matchAll(/case '([^']+)':/g)].map(m => m[1]);
}

describe('help', () => {
	it('lists exactly the commands onMessage answers', () => {
		assert.deepEqual(COMMANDS.map(c => c.command).sort(), commandsOfMain().sort());
	});

	it('names every command, in short lines', () => {
		for (const { command } of COMMANDS) {
			assert.ok(HELP.includes(command), command);
		}
		for (const line of HELP.split('\n')) {
			assert.ok(line.length <= 120, line);
		}
	});
});
