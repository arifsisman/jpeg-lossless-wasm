import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { Decoder as JsDecoder } from 'jpeg-lossless-decoder-js';
import init, { decode, readInfo, Decoder, lossless, JpegLosslessError, isReady } from 'jpeg-lossless-wasm';
import { encodeLossless, syntheticImage } from './encoder.mjs';
import { jpegFromDicom } from './dicom.mjs';

const dir = new URL('../../testdata/', import.meta.url).pathname;
const samples = readdirSync(dir).filter(f => f.endsWith('.dcm'));
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

test('the Node entry loads the module by itself', async () => {
	assert.equal(isReady(), true);
	await init(); // no-op
});

test('identical to jpeg-lossless-decoder-js on every sample file', () => {
	assert.equal(samples.length, 9);
	for (const name of samples) {
		const jpg = jpegFromDicom(dir + name);
		const expected = new Uint8Array(new JsDecoder().decompress(jpg.slice().buffer));
		const actual = new Uint8Array(new Decoder().decompress(jpg.slice().buffer));
		assert.deepEqual(actual, expected, name);
		const image = decode(jpg);
		assert.deepEqual(bytes(image.data), expected, name);
		assert.equal(image.data.byteLength, image.width * image.height * image.components * (image.bitsPerSample > 8 ? 2 : 1));
		assert.deepEqual(readInfo(jpg), { width: image.width, height: image.height, components: image.components, bitsPerSample: image.bitsPerSample });
	}
});

test('sample file shapes', () => {
	const info = name => readInfo(jpegFromDicom(dir + name));
	assert.deepEqual(info('jpeg_lossless_sel1-8bit.dcm'), { width: 512, height: 512, components: 1, bitsPerSample: 8 });
	assert.deepEqual(info('jpeg_lossless_sel1-rgb.dcm'), { width: 3072, height: 2048, components: 3, bitsPerSample: 8 });
	assert.deepEqual(info('jpeg_lossless_sel4.dcm'), { width: 256, height: 256, components: 1, bitsPerSample: 16 });
	assert.ok(decode(jpegFromDicom(dir + 'jpeg_lossless_sel4.dcm')).data instanceof Uint16Array);
	assert.ok(decode(jpegFromDicom(dir + 'jpeg_lossless_sel1-8bit.dcm')).data instanceof Uint8Array);
});

test('identical to jpeg-lossless-decoder-js on synthetic grayscale images', () => {
	for (const precision of [8, 12, 16]) {
		for (let predictor = 1; predictor <= 7; predictor++) {
			const data = syntheticImage(301, 199, 1, precision, predictor);
			const jpg = encodeLossless({ width: 301, height: 199, components: 1, precision, predictor, data });
			const expected = new Uint8Array(new JsDecoder().decompress(jpg.slice().buffer));
			const image = decode(jpg);
			assert.deepEqual(bytes(image.data), expected, `P=${precision} predictor ${predictor}`);
			assert.deepEqual(image.data, data);
		}
	}
});

test('round trip: precision, predictors, components, restarts, point transform, separate scans', () => {
	const width = 37;
	const height = 19;
	let cases = 0;
	for (const precision of [2, 5, 8, 9, 12, 16]) {
		for (const components of [1, 3, 4]) {
			for (let predictor = 1; predictor <= 7; predictor++) {
				for (const restartInterval of [0, width, 3 * width, 5, 1]) {
					for (const pointTransform of [0, Math.min(2, precision - 1)]) {
						for (const interleaved of components > 1 ? [true, false] : [true]) {
							const data = syntheticImage(width, height, components, precision, cases + 1);
							const options = { width, height, components, precision, predictor, restartInterval, pointTransform, interleaved, data };
							const image = decode(encodeLossless(options));
							const expected = data.map(v => (v >> pointTransform) << pointTransform);
							assert.deepEqual(image.data, expected, JSON.stringify({ ...options, data: undefined }));
							cases++;
						}
					}
				}
			}
		}
	}
	assert.ok(cases > 1000);
});

test('extreme values: full 16-bit range and difference category 16', () => {
	const width = 64;
	const height = 8;
	const data = new Uint16Array(width * height);
	for (let i = 0; i < data.length; i++) data[i] = i % 2 ? 0xffff : 0; // differences of +-65535 and 32768
	data[5] = 0x8000;
	for (let predictor = 1; predictor <= 7; predictor++) {
		const image = decode(encodeLossless({ width, height, components: 1, precision: 16, predictor, data }));
		assert.deepEqual(image.data, data);
	}
});

test('offset and length select the stream; every input type works', () => {
	const jpg = jpegFromDicom(dir + 'jpeg_lossless_sel2.dcm');
	const expected = decode(jpg).data;
	const padded = new Uint8Array(jpg.length + 100);
	padded.set(jpg, 37);
	assert.deepEqual(decode(padded, { offset: 37, length: jpg.length }).data, expected);
	assert.deepEqual(decode(padded.buffer, { offset: 37 }).data, expected); // trailing bytes after EOI are ignored
	assert.deepEqual(decode(Buffer.from(jpg)).data, expected);
	assert.deepEqual(decode(new DataView(padded.buffer, 37, jpg.length)).data, expected);
	assert.deepEqual(new Uint16Array(new Decoder().decompress(padded.buffer, 37, jpg.length)), expected);
	assert.throws(() => decode(jpg, { offset: 10, length: jpg.length }), JpegLosslessError);
	assert.throws(() => decode(jpg, { offset: -1 }), JpegLosslessError);
	assert.throws(() => decode('not bytes'), JpegLosslessError);
});

test('compat Decoder: numBytes, constructor buffer, lossless namespace', () => {
	const jpg = jpegFromDicom(dir + 'jpeg_lossless_sel1-8bit.dcm');
	const js = new JsDecoder().decode(jpg.slice().buffer, 0, jpg.length, 2);
	const ours = new Decoder().decode(jpg.slice().buffer, 0, jpg.length, 2);
	assert.ok(ours instanceof Uint16Array);
	assert.deepEqual(ours, js);
	assert.deepEqual(new Decoder(jpg.slice().buffer).decode(), new JsDecoder(jpg.slice().buffer).decode());
	assert.equal(lossless.Decoder, Decoder);
	const sixteen = jpegFromDicom(dir + 'jpeg_lossless_sel3.dcm');
	assert.deepEqual(new Decoder(null, 1).decode(sixteen), Uint8Array.from(decode(sixteen).data, v => v & 0xff));
});

test('non-lossless and broken input throws JpegLosslessError', () => {
	const cases = {
		empty: new Uint8Array(0),
		'not a JPEG': Uint8Array.of(1, 2, 3, 4),
		'SOI only': Uint8Array.of(0xff, 0xd8),
		'SOI, EOI': Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
		baseline: Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0),
		progressive: Uint8Array.of(0xff, 0xd8, 0xff, 0xc2, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0),
		arithmetic: Uint8Array.of(0xff, 0xd8, 0xff, 0xcb, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0),
	};
	for (const [name, input] of Object.entries(cases)) {
		assert.throws(() => decode(input), JpegLosslessError, name);
	}
	assert.throws(() => decode(cases.baseline), /not a lossless JPEG.*baseline/);
});

test('truncated streams throw', () => {
	const data = syntheticImage(64, 48, 3, 12);
	for (const restartInterval of [0, 64]) {
		const jpg = encodeLossless({ width: 64, height: 48, components: 3, precision: 12, restartInterval, data });
		// The last two bytes are EOI: without it the image is still complete and decodes.
		assert.deepEqual(decode(jpg.subarray(0, jpg.length - 2)).data, data);
		for (let end = 0; end < jpg.length - 2; end++) {
			assert.throws(() => decode(jpg.subarray(0, end)), JpegLosslessError, `cut at ${end}`);
		}
	}
	const real = jpegFromDicom(dir + 'jpeg_lossless_sel1-rgb.dcm');
	for (const end of [100, 1000, real.length >> 1, real.length - 3]) {
		assert.throws(() => decode(real.subarray(0, end)), /truncated/);
	}
});

test('corrupt streams decode or throw JpegLosslessError, never trap', () => {
	let seed = 12345;
	const random = n => ((seed = (seed * 1103515245 + 12345) >>> 0) % n);
	const sources = [
		encodeLossless({ width: 40, height: 30, components: 3, precision: 16, predictor: 6, restartInterval: 40, data: syntheticImage(40, 30, 3, 16) }),
		encodeLossless({ width: 40, height: 30, components: 1, precision: 8, predictor: 4, data: syntheticImage(40, 30, 1, 8) }),
		jpegFromDicom(dir + 'jpeg_lossless_sel7.dcm'),
	];
	let errors = 0;
	for (let i = 0; i < 3000; i++) {
		const input = sources[i % sources.length].slice();
		const flips = 1 + random(4);
		for (let k = 0; k < flips; k++) {
			// Headers are in the first ~100 bytes: corrupt them more often.
			const at = random(2) ? random(Math.min(120, input.length)) : random(input.length);
			input[at] = random(4) ? random(256) : 0xff;
		}
		try {
			decode(input);
		} catch (error) {
			assert.ok(error instanceof JpegLosslessError, `${error}`);
			errors++;
		}
	}
	assert.ok(errors > 100);
	// The module still works.
	assert.equal(decode(sources[2]).width, 256);
});
