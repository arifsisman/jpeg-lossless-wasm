// Node benchmark: node --expose-gc bench/node-bench.mjs (run bench/make-samples.mjs first).
import { readFileSync, writeFileSync } from 'node:fs';
import { Decoder as JsDecoder } from 'jpeg-lossless-decoder-js';
import { decode } from 'jpeg-lossless-wasm';
import { initSync } from '../pkg/jpeg_lossless_wasm.js';
import { runBench, markdown } from './run.mjs';

const samples = new URL('samples/', import.meta.url);
const wasm = initSync({ module: readFileSync(new URL('../pkg/jpeg_lossless_wasm_bg.wasm', import.meta.url)) }); // already loaded: returns the exports
const cases = JSON.parse(readFileSync(new URL('cases.json', samples))).map(c => ({ ...c, bytes: new Uint8Array(readFileSync(new URL(c.file, samples))) }));
const rows = runBench(cases, { JsDecoder, decode, wasm, gc: globalThis.gc });
const title = `Node ${process.version}, ${process.arch}`;
writeFileSync(new URL('results-node.md', import.meta.url), markdown(rows, title));
