// A small JPEG Lossless (T.81 Annex H) encoder, for tests and benchmarks only: it makes streams the decoder must
// read back exactly. Huffman tables are built from the difference statistics (T.81 Annex K.2 / K.3).
//
// encodeLossless({ width, height, components, precision, data, predictor = 1, pointTransform = 0,
//                  restartInterval = 0, interleaved = true }) -> Uint8Array
// `data` holds the samples interleaved, row by row (Uint8Array or Uint16Array). `restartInterval` counts MCUs:
// pixels in an interleaved scan, samples in a one-component scan.

export function encodeLossless(options) {
	const { width, height, components, precision, data } = options;
	const predictor = options.predictor ?? 1;
	const pt = options.pointTransform ?? 0;
	const restart = options.restartInterval ?? 0;
	const interleaved = options.interleaved ?? true;
	const out = [];
	const u16 = v => out.push(v >> 8, v & 0xff);
	const marker = m => out.push(0xff, m);

	marker(0xd8); // SOI
	marker(0xc3); // SOF3
	u16(8 + 3 * components);
	out.push(precision);
	u16(height);
	u16(width);
	out.push(components);
	for (let c = 0; c < components; c++) out.push(c + 1, 0x11, 0);
	if (restart) {
		marker(0xdd);
		u16(4);
		u16(restart);
	}

	const scans = interleaved ? [[...Array(components).keys()]] : [...Array(components).keys()].map(c => [c]);
	for (const comps of scans) {
		const diffs = differences(options, comps, predictor, pt, restart);
		const freq = new Array(17).fill(0);
		for (const d of diffs) freq[category(d)]++;
		const { bits, values } = huffmanTable(freq);
		marker(0xc4); // DHT, table class 0 id 0
		u16(2 + 1 + 16 + values.length);
		out.push(0x00, ...bits, ...values);
		marker(0xda); // SOS
		u16(6 + 2 * comps.length);
		out.push(comps.length);
		for (const c of comps) out.push(c + 1, 0x00);
		out.push(predictor, 0, pt);
		writeScan(out, diffs, comps.length, restart, codes(bits, values));
	}
	marker(0xd9); // EOI
	return Uint8Array.from(out);
}

/** The differences of a scan, in coding order, each in -32768..32767 (arithmetic modulo 2^16). */
function differences({ width, height, components, precision, data }, comps, predictor, pt, restart) {
	const n = comps.length;
	const sample = (x, y, c) => data[(y * width + x) * components + c] >> pt;
	const diffs = new Int32Array(width * height * n);
	let k = 0;
	let mcu = 0;
	let firstRow = 0;
	let firstX = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (restart && mcu > 0 && mcu % restart === 0) {
				firstRow = y;
				firstX = x;
			}
			mcu++;
			for (const c of comps) {
				let p;
				if (y === firstRow) p = x === firstX ? 1 << (precision - pt - 1) : sample(x - 1, y, c);
				else if (x === 0) p = sample(x, y - 1, c);
				else {
					const a = sample(x - 1, y, c);
					const b = sample(x, y - 1, c);
					const cc = sample(x - 1, y - 1, c);
					p = [0, a, b, cc, a + b - cc, a + ((b - cc) >> 1), b + ((a - cc) >> 1), (a + b) >> 1][predictor];
				}
				let d = (sample(x, y, c) - p) & 0xffff;
				if (d >= 0x8000) d -= 0x10000;
				diffs[k++] = d;
			}
		}
	}
	return diffs;
}

function category(d) {
	if (d === 0) return 0;
	if (d === -32768) return 16;
	return 32 - Math.clz32(Math.abs(d));
}

/** T.81 K.2 (code sizes from frequencies) and K.3 (limit to 16 bits, reserve the all-ones code). */
function huffmanTable(counts) {
	const freq = new Array(257).fill(0);
	counts.forEach((f, i) => (freq[i] = f));
	freq[256] = 1;
	const size = new Array(257).fill(0);
	const others = new Array(257).fill(-1);
	for (;;) {
		let c1 = -1;
		let c2 = -1;
		let v = Infinity;
		for (let i = 0; i < 257; i++) if (freq[i] && freq[i] <= v) [v, c1] = [freq[i], i];
		v = Infinity;
		for (let i = 0; i < 257; i++) if (freq[i] && freq[i] <= v && i !== c1) [v, c2] = [freq[i], i];
		if (c2 < 0) break;
		freq[c1] += freq[c2];
		freq[c2] = 0;
		size[c1]++;
		while (others[c1] >= 0) size[(c1 = others[c1])]++;
		others[c1] = c2;
		size[c2]++;
		while (others[c2] >= 0) size[(c2 = others[c2])]++;
	}
	const bits = new Array(33).fill(0);
	for (let i = 0; i < 257; i++) if (size[i]) bits[size[i]]++;
	for (let i = 32; i > 16; i--) {
		while (bits[i] > 0) {
			let j = i - 2;
			while (bits[j] === 0) j--;
			bits[i] -= 2;
			bits[i - 1]++;
			bits[j + 1] += 2;
			bits[j]--;
		}
	}
	let i = 16;
	while (bits[i] === 0) i--;
	bits[i]--; // drop the reserved symbol 256
	const values = [];
	for (let len = 1; len <= 32; len++) for (let s = 0; s < 256; s++) if (size[s] === len) values.push(s);
	return { bits: bits.slice(1, 17), values };
}

/** Canonical codes: symbol -> [code, length]. */
function codes(bits, values) {
	const table = new Map();
	let code = 0;
	let k = 0;
	for (let len = 1; len <= 16; len++) {
		for (let i = 0; i < bits[len - 1]; i++) table.set(values[k++], [code++, len]);
		code <<= 1;
	}
	return table;
}

function writeScan(out, diffs, n, restart, table) {
	let acc = 0;
	let count = 0;
	const put = (value, len) => {
		for (let i = len - 1; i >= 0; i--) {
			acc = (acc << 1) | ((value >> i) & 1);
			if (++count === 8) {
				out.push(acc);
				if (acc === 0xff) out.push(0);
				acc = 0;
				count = 0;
			}
		}
	};
	const flush = () => {
		if (count) put(0xff, 8 - count); // pad with 1 bits
	};
	let rst = 0;
	for (let i = 0; i < diffs.length; i++) {
		if (restart && i > 0 && i % (restart * n) === 0) {
			flush();
			out.push(0xff, 0xd0 + rst);
			rst = (rst + 1) & 7;
		}
		const d = diffs[i];
		const t = category(d);
		const [code, len] = table.get(t);
		put(code, len);
		if (t > 0 && t < 16) put(d > 0 ? d : d + (1 << t) - 1, t);
	}
	flush();
}

/** A smooth test image with noise, like a radiograph: gradient + rings + noise, `precision` bits. */
export function syntheticImage(width, height, components, precision, seed = 1) {
	const data = precision > 8 ? new Uint16Array(width * height * components) : new Uint8Array(width * height * components);
	const max = (1 << precision) - 1;
	let s = seed >>> 0 || 1;
	const random = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const r = Math.hypot(x - width / 2, y - height / 2) / Math.max(width, height);
			const base = 0.5 + 0.3 * Math.cos(r * 20) * (1 - r) + 0.15 * (x / width - y / height);
			for (let c = 0; c < components; c++) {
				const v = base * (1 - 0.1 * c) * max + (random() - 0.5) * max * 0.01;
				data[(y * width + x) * components + c] = Math.max(0, Math.min(max, Math.round(v)));
			}
		}
	}
	return data;
}
