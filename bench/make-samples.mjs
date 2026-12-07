// Writes the benchmark inputs to bench/samples/ (git-ignored): the first frame of every DICOM file in testdata/,
// and synthetic images made with the test encoder (the large 16-bit radiograph-like image is ~3000 x 3000).
import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { encodeLossless, syntheticImage } from '../tests/js/encoder.mjs';
import { jpegFromDicom } from '../tests/js/dicom.mjs';

const out = new URL('samples/', import.meta.url);
mkdirSync(out, { recursive: true });
const testdata = new URL('../testdata/', import.meta.url).pathname;
const cases = [];

for (const file of readdirSync(testdata).filter(f => f.endsWith('.dcm')).sort()) {
	const name = file.replace(/^jpeg_lossless_|\.dcm$/g, '');
	writeFileSync(new URL(`${name}.jpg`, out), jpegFromDicom(testdata + file));
	cases.push({ name, file: `${name}.jpg`, source: 'testdata' });
}

const synthetic = [
	{ name: 'synthetic CT 512² 12-bit p1', width: 512, height: 512, precision: 12, predictor: 1 },
	{ name: 'synthetic CR 3000² 16-bit p1', width: 3000, height: 3000, precision: 16, predictor: 1 },
	{ name: 'synthetic CR 3000² 16-bit p7', width: 3000, height: 3000, precision: 16, predictor: 7 },
	{ name: 'synthetic DX 3000² 12-bit p1 restart', width: 3000, height: 3000, precision: 12, predictor: 1, restartInterval: 3000 },
];
for (const s of synthetic) {
	const file = `${s.name.replace(/[^a-z0-9]+/gi, '-')}.jpg`;
	if (!existsSync(new URL(file, out))) {
		const data = syntheticImage(s.width, s.height, 1, s.precision, 7);
		writeFileSync(new URL(file, out), encodeLossless({ ...s, components: 1, data }));
	}
	cases.push({ name: s.name, file, source: 'synthetic', restart: !!s.restartInterval });
}
writeFileSync(new URL('cases.json', out), JSON.stringify(cases, null, '\t'));
console.log(`${cases.length} samples in ${out.pathname}`);
