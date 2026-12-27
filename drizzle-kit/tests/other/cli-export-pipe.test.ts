import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const cli = resolve(process.cwd(), 'src/cli/index.ts');
const tsx = resolve(process.cwd(), 'node_modules/.bin/tsx');
const tsconfig = resolve(process.cwd(), 'tsconfig.json');

let dir: string;

beforeAll(() => {
	dir = mkdtempSync(resolve(process.cwd(), 'tests/other/export-pipe-'));
	let schema = 'import { pgTable, text } from "drizzle-orm/pg-core";\n';
	for (let i = 0; i < 2000; i++) {
		schema +=
			`export const t${i} = pgTable("a_table_with_a_long_name_${i}", { id: text().primaryKey(), value: text().notNull(), other: text().notNull() });\n`;
	}
	writeFileSync(join(dir, 'schema.ts'), schema);
});

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

const runExport = (delayRead: boolean) =>
	new Promise<{ stdout: string; code: number | null }>((resolvePromise, reject) => {
		const child = spawn(
			tsx,
			['--tsconfig', tsconfig, cli, 'export', '--sql', '--dialect', 'postgresql', '--schema', './schema.ts'],
			{ cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
		);
		const chunks: Buffer[] = [];
		const read = () => child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
		if (delayRead) {
			child.stdout.pause();
			setTimeout(() => {
				read();
				child.stdout.resume();
			}, 1000);
		} else {
			read();
		}
		child.on('error', reject);
		child.on('close', (code) => resolvePromise({ stdout: Buffer.concat(chunks).toString(), code }));
	});

test('export --sql writes the whole output when stdout is a pipe', async () => {
	const file = await runExport(false);
	const piped = await runExport(true);

	expect(file.code).toBe(0);
	expect(file.stdout.length).toBeGreaterThan(200000);
	expect(piped.code).toBe(0);
	expect(piped.stdout).toBe(file.stdout);
}, 60000);

test('export --sql exits cleanly when the reader closes the pipe early', async () => {
	const result = await new Promise<{ code: number | null; stderr: string }>((resolvePromise, reject) => {
		const child = spawn(
			tsx,
			['--tsconfig', tsconfig, cli, 'export', '--sql', '--dialect', 'postgresql', '--schema', './schema.ts'],
			{ cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
		);
		let stderr = '';
		child.stderr.on('data', (chunk: Buffer) => stderr += chunk);
		child.stdout.once('data', () => child.stdout.destroy());
		child.on('error', reject);
		child.on('close', (code) => resolvePromise({ code, stderr }));
	});

	expect(result.stderr).not.toContain("Unhandled 'error' event");
	expect(result.code).toBe(0);
}, 60000);
