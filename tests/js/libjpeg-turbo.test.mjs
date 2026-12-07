// Cross-check with libjpeg-turbo (3.0+ has lossless JPEG): streams made by its `cjpeg -lossless` (an encoder
// independent of ours) must decode to exactly what its `djpeg` gives. Skipped when cjpeg/djpeg are not installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from 'jpeg-lossless-wasm';
import { syntheticImage } from './encoder.mjs';

const probe = spawnSync('djpeg', ['-version'], { encoding: 'utf8' }); // prints to stderr
const version = `${probe.stdout ?? ''}${probe.stderr ?? ''}`;
const lossless = version && Number(/version (\d+)/.exec(version)?.[1]) >= 3;

function run(command, args) {
	const result = spawnSync(command, args, { encoding: 'utf8' });
	if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${result.stderr}`);
}

/** PGM / PPM (P5 / P6) with maxval 2^precision - 1. */
function pnm(width, height, components, precision, data) {
	const header = Buffer.from(`${components === 1 ? 'P5' : 'P6'}\n${width} ${height}\n${(1 << precision) - 1}\n`);
	const body = Buffer.alloc(data.length * (precision > 8 ? 2 : 1));
	data.forEach((v, i) => (precision > 8 ? body.writeUInt16BE(v, 2 * i) : (body[i] = v)));
	return Buffer.concat([header, body]);
}

function readPnm(bytes) {
	const text = bytes.subarray(0, 64).toString('latin1');
	const [, , w, h, max] = /^(P5|P6)\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(text);
	const offset = /^(P5|P6)\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(text)[0].length;
	const body = bytes.subarray(offset);
	if (Number(max) < 256) return Uint8Array.from(body);
	const out = new Uint16Array(body.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = body.readUInt16BE(2 * i);
	return out;
}

test('identical to libjpeg-turbo on cjpeg -lossless streams', { skip: !lossless && 'libjpeg-turbo 3+ (cjpeg/djpeg) not installed' }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'jpeg-lossless-wasm-'));
	try {
		let cases = 0;
		const width = 61;
		const height = 23;
		for (const precision of [2, 8, 12, 16]) {
			for (const components of [1, 3]) {
				for (let psv = 1; psv <= 7; psv++) {
					for (const pt of [0, Math.min(3, precision - 1)]) {
						for (const restart of [[], ['-restart', '2'], ['-restart', '1']]) {
							const data = syntheticImage(width, height, components, precision, cases + 7);
							writeFileSync(join(dir, 'in.pnm'), pnm(width, height, components, precision, data));
							const args = ['-lossless', `${psv},${pt}`, '-precision', String(precision), ...restart, '-outfile', join(dir, 'a.jpg'), join(dir, 'in.pnm')];
							run('cjpeg', args);
							const jpg = readFileSync(join(dir, 'a.jpg'));
							run('djpeg', ['-pnm', '-outfile', join(dir, 'out.pnm'), join(dir, 'a.jpg')]);
							const expected = readPnm(readFileSync(join(dir, 'out.pnm')));
							const image = decode(jpg);
							assert.equal(image.components, components);
							assert.deepEqual(image.data, expected, args.join(' '));
							cases++;
						}
					}
				}
			}
		}
		assert.equal(cases, 4 * 2 * 7 * 2 * 3);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
