// The benchmark itself, shared by Node (node-bench.mjs) and the browser (browser.html).
//
// For each sample: jpeg-lossless-decoder-js time, jpeg-lossless-wasm `decode()` time (everything a caller pays),
// and, measured separately with the same sizes, the two copies inside it: input bytes into WebAssembly memory,
// decoded samples out of it.

function time(fn, minMs = 300) {
	for (let i = 0; i < 2; i++) fn();
	let n = 0;
	const t0 = performance.now();
	let t;
	do {
		fn();
		n++;
	} while ((t = performance.now() - t0) < minMs);
	return t / n;
}

export function runBench(cases, { JsDecoder, decode, wasm, log = console.log, gc = () => {} }) {
	const rows = [];
	for (const { name, bytes, restart } of cases) {
		gc();
		const image = decode(bytes);
		const outBytes = image.data.byteLength;
		const js = new Uint8Array(new JsDecoder().decompress(bytes.slice().buffer));
		// jpeg-lossless-decoder-js predicts restart intervals differently from T.81 (see README): no comparison there.
		const same = restart ? null : js.length === outBytes && js.every((v, i) => v === new Uint8Array(image.data.buffer)[i]);
		const buffer = bytes.slice().buffer;
		const tJs = time(() => new JsDecoder().decompress(buffer));
		const tWasm = time(() => decode(bytes));
		const tIn = time(() => {
			const ptr = wasm.__wbindgen_malloc(bytes.length, 1);
			new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
			wasm.__wbindgen_free(ptr, bytes.length, 1);
		});
		const ptr = wasm.__wbindgen_malloc(outBytes, 2);
		const tOut = time(() => new Uint8Array(wasm.memory.buffer, ptr, outBytes).slice());
		wasm.__wbindgen_free(ptr, outBytes, 2);
		const row = {
			name,
			size: `${image.width}×${image.height}${image.components > 1 ? `×${image.components}` : ''} ${image.bitsPerSample}-bit`,
			kb: Math.round(bytes.length / 1024),
			same,
			js: tJs,
			wasm: tWasm,
			copyIn: tIn,
			copyOut: tOut,
		};
		rows.push(row);
		log(`${name.padEnd(40)} ${row.size.padEnd(22)} js ${tJs.toFixed(2).padStart(8)} ms  wasm ${tWasm.toFixed(2).padStart(7)} ms  ${(tJs / tWasm).toFixed(1).padStart(5)}x  copy in ${tIn.toFixed(2)} out ${tOut.toFixed(2)}  ${same === null ? '' : same ? 'identical' : 'DIFFERENT'}`);
	}
	return rows;
}

export function markdown(rows, title) {
	const f = v => (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : v.toFixed(0));
	const lines = [
		`### ${title}`,
		'',
		'| sample | image | stream KB | jpeg-lossless-decoder-js ms | jpeg-lossless-wasm ms | speedup | copy in ms | copy out ms | same output |',
		'|---|---|--:|--:|--:|--:|--:|--:|---|',
	];
	for (const r of rows) {
		lines.push(`| ${r.name} | ${r.size} | ${r.kb} | ${f(r.js)} | ${f(r.wasm)} | ${(r.js / r.wasm).toFixed(1)}x | ${f(r.copyIn)} | ${f(r.copyOut)} | ${r.same === null ? 'n/a (restarts)' : r.same ? 'yes' : '**no**'} |`);
	}
	return lines.join('\n') + '\n';
}
