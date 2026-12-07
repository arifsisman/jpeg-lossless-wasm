// Writes small synthetic JPEG Lossless streams to testdata/synthetic/ (seeds for the Rust tests and fuzzing):
// restart intervals, separate scans per component, point transform, 4 components, 2-bit and 16-bit precision.
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodeLossless, syntheticImage } from '../tests/js/encoder.mjs';

const dir = new URL('../testdata/synthetic/', import.meta.url);
mkdirSync(dir, { recursive: true });
const fixtures = {
	'rgb16-p6-restart.jpg': { width: 48, height: 32, components: 3, precision: 16, predictor: 6, restartInterval: 48 },
	'rgb8-p4-scans.jpg': { width: 40, height: 24, components: 3, precision: 8, predictor: 4, interleaved: false },
	'gray12-p7-pt2.jpg': { width: 33, height: 21, components: 1, precision: 12, predictor: 7, pointTransform: 2 },
	'cmyk8-p5-restart7.jpg': { width: 20, height: 12, components: 4, precision: 8, predictor: 5, restartInterval: 7 },
	'gray2-p1.jpg': { width: 16, height: 16, components: 1, precision: 2, predictor: 1 },
};
for (const [name, options] of Object.entries(fixtures)) {
	const data = syntheticImage(options.width, options.height, options.components, options.precision, name.length);
	writeFileSync(new URL(name, dir), encodeLossless({ ...options, data }));
	writeFileSync(new URL(name.replace('.jpg', '.raw'), dir), Buffer.from(data.map(v => (v >> (options.pointTransform ?? 0)) << (options.pointTransform ?? 0)).buffer));
}
console.log(`wrote ${Object.keys(fixtures).length} fixtures to ${dir.pathname}`);
