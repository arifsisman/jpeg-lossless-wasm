# jpeg-lossless-wasm

A fast JPEG Lossless decoder for DICOM images, in the browser, in Web Workers and in Node.js. The core is Rust compiled
to WebAssembly, with no C code and no Emscripten. It is a drop-in replacement for
[`jpeg-lossless-decoder-js`](https://www.npmjs.com/package/jpeg-lossless-decoder-js) and **5 to 11 times faster**.

- **DICOM transfer syntaxes** `1.2.840.10008.1.2.4.57` (JPEG Lossless, Non-Hierarchical, Process 14) and
  `1.2.840.10008.1.2.4.70` (Process 14, Selection Value 1).
- 2 to 16-bit samples, predictors 1 to 7, 1 to 4 components (grayscale, RGB), point transform, restart intervals,
  one scan per component.
- **Exact**: identical output to `jpeg-lossless-decoder-js` on its test files, and to libjpeg-turbo 3 on 336 streams
  made by its encoder (every predictor, point transform, restarts, RGB, 2 to 16-bit).
- **Safe on damaged files**: truncated or corrupt data throws a `JpegLosslessError`. The decoder never crashes; it
  has been fuzz-tested with a million damaged streams.
- Small: 20 KB of WebAssembly (gzip), plus 5 KB of JavaScript.

> **Not for diagnostic use.** This is not a medical device. It has not been validated for clinical use, so do not use
> it for diagnosis or treatment decisions.

## Install

```sh
npm install jpeg-lossless-wasm
```

### Module format

jpeg-lossless-wasm is an ES module only; there is no CommonJS build. Use `import` (or `await import()`) in browsers,
bundlers and Node. `require('jpeg-lossless-wasm')` also works on Node 20.19+ / 22.12+, which load ES modules from
`require()` (the package has no top-level await). Jest in its default CommonJS mode does not transform
`node_modules`: add `jpeg-lossless-wasm` to the `transformIgnorePatterns` exceptions, or run Jest in native ESM mode.

## Use

```js
import init, { decode } from 'jpeg-lossless-wasm';

await init(); // loads jpeg_lossless_wasm_bg.wasm once (Node: not needed)

// `fragment`: the JPEG stream of one frame, e.g. the encapsulated PixelData fragment of a DICOM file.
const image = decode(fragment);
// { width: 512, height: 512, components: 1, bitsPerSample: 16, data: Uint16Array(262144) }
```

`data` holds the samples row by row; for colour images they are interleaved (`R G B R G B ...`). It is a
`Uint8Array` for 2 to 8-bit precision and a `Uint16Array` for 9 to 16-bit. Values are unsigned, as stored in the
stream: apply the DICOM `PixelRepresentation` (signed data), `RescaleSlope` / `RescaleIntercept` and windowing
yourself.

The stream can sit inside a larger buffer:

```js
const image = decode(dicomBytes, { offset: fragmentOffset, length: fragmentLength });
```

`bytes` can be an `ArrayBuffer`, a `Uint8Array` (or any typed array), a `DataView` or a Node `Buffer`. Offsets
count from the start of the view. Multi-frame DICOM images have one stream per frame: decode them one at a time.

`readInfo(bytes, { offset, length })` reads only the frame header: `{ width, height, components, bitsPerSample }`.

### Loading the WebAssembly module

In Node the `node` export condition loads the module synchronously from disk, so `decode` works right after
`import`. Everywhere else, call `init()` once. By default it fetches `jpeg_lossless_wasm_bg.wasm` next to the
generated glue code (`new URL(..., import.meta.url)`), which Vite, webpack 5, Rollup and esbuild handle. You can also
pass the URL, a `Response`, the bytes or a compiled `WebAssembly.Module`:

```js
import init from 'jpeg-lossless-wasm';
import wasmUrl from 'jpeg-lossless-wasm/jpeg_lossless_wasm_bg.wasm?url'; // Vite

await init(wasmUrl);
```

`initSync(bytesOrModule)` loads it synchronously (for example in a worker that already has the bytes).

### In a Web Worker

```js
// worker.js (module worker)
import init, { decode } from 'jpeg-lossless-wasm';
const ready = init();

onmessage = async ({ data: { fragment } }) => {
  await ready;
  const image = decode(fragment);
  postMessage(image, [image.data.buffer]); // transferred, not copied
};
```

## Migrating from jpeg-lossless-decoder-js

The package exports a `Decoder` class with the same methods and output, so changing the import is enough:

```diff
- import { Decoder } from 'jpeg-lossless-decoder-js';
+ import init, { Decoder } from 'jpeg-lossless-wasm';
+ await init(); // browsers only, once

  const decoder = new Decoder();
  const buffer = decoder.decompress(pixelData.buffer, pixelData.byteOffset, pixelData.length); // ArrayBuffer
  // or, as a typed array:
  const samples = decoder.decode(pixelData.buffer, pixelData.byteOffset, pixelData.length, numBytes); // Uint8Array | Uint16Array
```

`import * as jpeg from ...; new jpeg.lossless.Decoder()` (the old namespace) works too. `numBytes` (1 or 2) forces the
sample size, like the original.

For new code, `decode()` is simpler: it also returns the width, height, component count and precision.

### Differences from jpeg-lossless-decoder-js

The output is identical on ordinary DICOM streams. Where `jpeg-lossless-decoder-js` decodes some valid streams
wrongly, this package follows the standard (ITU-T T.81 Annex H) and agrees with libjpeg-turbo:

- **Restart intervals** with predictors 2 to 7: the first row after each restart marker uses the left neighbour as
  predictor. `jpeg-lossless-decoder-js` uses the selected predictor there, which gives wrong pixels.
- **Point transform** (Pt > 0): samples are shifted back up by Pt. `jpeg-lossless-decoder-js` ignores Pt.
- **16-bit colour**: `jpeg-lossless-decoder-js` returns only the first component; this package returns all three,
  interleaved.
- **One scan per component** (non-interleaved colour): `jpeg-lossless-decoder-js` decodes only the first scan.
- **Damaged data** throws a `JpegLosslessError`. `jpeg-lossless-decoder-js` returns partly decoded (or zero) pixels for
  truncated streams. A stream that only lacks its final EOI marker still decodes.
- **Lossy JPEG** (baseline, progressive), arithmetic coding and hierarchical streams throw an error naming the frame
  type; `jpeg-lossless-decoder-js` decodes them as lossless and returns garbage.

### Not supported

Sampling factors other than 1x1 (DICOM lossless streams do not use subsampling), image height set by a DNL marker,
arithmetic coding and hierarchical (SOF7) streams. Each throws a `JpegLosslessError` with a clear message.

## API

| export | |
|---|---|
| `init(input?)` (default export) | Loads the WebAssembly module once. Not needed in Node. |
| `initSync(bytesOrModule)`, `isReady()` | Synchronous loading; whether it is loaded. |
| `decode(bytes, { offset?, length? })` | `{ width, height, components, bitsPerSample, data }` |
| `readInfo(bytes, { offset?, length? })` | `{ width, height, components, bitsPerSample }` |
| `Decoder`, `lossless.Decoder` | `jpeg-lossless-decoder-js` compatible: `decompress()` → `ArrayBuffer`, `decode()` → typed array |
| `JpegLosslessError` | Thrown for every error. |

TypeScript declarations are included.

## Benchmark

Decode time per image, Apple M1 Pro. "jpeg-lossless-wasm ms" is everything a caller pays (`decode()`), including the
two copies, which are also shown on their own: the input stream into WebAssembly memory and the decoded samples
back out. The copies take 1-3% of the time.

The `sel*` samples are the test files of `jpeg-lossless-decoder-js` (`sel1`-`sel7`: predictors 1 to 7). The synthetic
images are made by the test encoder in `tests/js/encoder.mjs` (a smooth image with noise, like a radiograph), as no
large free 16-bit lossless DICOM image was at hand.

| sample | image | stream KB | jpeg-lossless-decoder-js ms | jpeg-lossless-wasm ms | speedup | copy in ms | copy out ms |
|---|---|--:|--:|--:|--:|--:|--:|
| sel1-8bit | 512×512 8-bit | 72 | 8.15 | 1.56 | 5.2x | 0.00 | 0.01 |
| sel1-rgb | 3072×2048 RGB 8-bit | 4572 | 945 | 109 | 8.7x | 0.10 | 0.60 |
| sel1 (predictor 1) | 256×256 16-bit | 48 | 3.25 | 0.48 | 6.8x | 0.00 | 0.00 |
| sel4 (predictor 4) | 256×256 16-bit | 45 | 4.31 | 0.47 | 9.2x | 0.00 | 0.00 |
| sel7 (predictor 7) | 256×256 16-bit | 44 | 4.59 | 0.47 | 9.8x | 0.00 | 0.00 |
| synthetic CT, predictor 1 | 512×512 12-bit | 214 | 12.5 | 1.69 | 7.4x | 0.00 | 0.02 |
| synthetic CR, predictor 1 | 3000×3000 16-bit | 11320 | 467 | 68.3 | 6.8x | 0.25 | 0.58 |
| synthetic CR, predictor 7 | 3000×3000 16-bit | 11060 | 649 | 69.3 | 9.4x | 0.24 | 0.62 |
| synthetic DX, predictor 1, restarts | 3000×3000 12-bit | 6947 | 411 | 61.7 | 6.7x | 0.15 | 0.58 |

Node 22.22, arm64. In Chromium 156 the results are within a few percent (speedups 6.6x to 11.2x; the copy out of
WebAssembly memory takes about 2 ms for 18 MB there). Full tables: [Node](bench/results-node.md),
[Chromium](bench/results-chromium.md). Outputs are compared before timing: identical on every sample (restart
streams excluded, see above).

Run it yourself:

```sh
npm run build
node bench/make-samples.mjs
npm run bench
```

For the browser, serve the repository root (`python3 -m http.server 8765`) and open
`http://localhost:8765/bench/browser.html`.

### Size

| | minified + gzip |
|---|--:|
| jpeg-lossless-wasm (WebAssembly + glue + wrapper) | 20 KB + 2.6 KB + 2 KB |
| jpeg-lossless-decoder-js | 4.3 KB |

This package is bigger: its reason to exist is speed. The decoder is written for lossless JPEG only; the first
version wrapped the `jpeg-decoder` crate, whose lossy code made the WebAssembly 45 KB (gzip) and the decoding 2x
slower.

## Development

Needs Rust with the `wasm32-unknown-unknown` target, [wasm-pack](https://rustwasm.github.io/wasm-pack/) and Node 20.19+.

```sh
npm install
npm run build   # wasm-pack build --target web
npm test        # Rust tests, Node tests, TypeScript declaration check
```

- `src/decoder.rs` is the decoder (plain Rust, no WebAssembly dependency); `src/lib.rs` is the JavaScript binding;
  `js/` is the public wrapper.
- `tests/decode.rs` compares the sample files with the `jpeg-decoder` crate, and fuzzes damaged streams
  (`FUZZ_ITERATIONS=1000000 cargo test --release damaged`).
- `tests/js/` compares with `jpeg-lossless-decoder-js`, round-trips over 1000 streams from the test encoder, checks
  truncated and corrupt input, and (when libjpeg-turbo 3 is installed) compares with `cjpeg` / `djpeg`.

## License

MIT, see [LICENSE](LICENSE).

The test files `testdata/jpeg_lossless_*.dcm` come from
[JPEGLosslessDecoderJS](https://github.com/rii-mango/JPEGLosslessDecoderJS) (MIT, Copyright (c) 2015 RII-UTHSCSA); see
[testdata/LICENSE](testdata/LICENSE). They are not included in the npm package.
