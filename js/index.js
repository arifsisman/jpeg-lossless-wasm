// jpeg-lossless-wasm: a JPEG Lossless (ITU-T T.81 Process 14, DICOM) decoder with a Rust/WebAssembly core.
//
// Load the WebAssembly module once with `await init()` (or `initSync`); the Node entry does it by itself.
import wasmInit, { initSync as wasmInitSync, decode as wasmDecode, info as wasmInfo } from '../pkg/jpeg_lossless_wasm.js';

/** Every error this package throws (bad input, unsupported stream, module not loaded). */
export class JpegLosslessError extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = 'JpegLosslessError';
	}
}

let ready = false;
let loading;

/**
 * Loads the WebAssembly module (once; later calls wait for the first). `input` is optional: the URL of
 * jpeg_lossless_wasm_bg.wasm, its bytes, a Response or a WebAssembly.Module. By default the file next to the
 * generated glue is fetched (`new URL('jpeg_lossless_wasm_bg.wasm', import.meta.url)`).
 */
export default async function init(input) {
	if (ready) return;
	loading ??= wasmInit(input === undefined ? undefined : { module_or_path: input }).then(
		() => {
			ready = true;
		},
		error => {
			loading = undefined;
			throw error;
		},
	);
	await loading;
}
export { init };

/** Loads the WebAssembly module synchronously from its bytes or a WebAssembly.Module. */
export function initSync(module) {
	if (ready) return;
	wasmInitSync({ module });
	ready = true;
}

/** True once the WebAssembly module is loaded. */
export function isReady() {
	return ready;
}

/** Returns a Uint8Array over `bytes` (ArrayBuffer, typed array, DataView or Buffer), limited to offset/length. */
function view(bytes, offset = 0, length) {
	let u8;
	if (bytes instanceof Uint8Array) u8 = bytes;
	else if (ArrayBuffer.isView(bytes)) u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	else if (bytes instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && bytes instanceof SharedArrayBuffer))
		u8 = new Uint8Array(bytes);
	else throw new JpegLosslessError('expected an ArrayBuffer, a typed array, a DataView or a Buffer');
	offset ??= 0;
	length ??= u8.length - offset;
	if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > u8.length)
		throw new JpegLosslessError(`offset ${offset} / length ${length} are outside the ${u8.length}-byte input`);
	return offset === 0 && length === u8.length ? u8 : u8.subarray(offset, offset + length);
}

/** Runs a WebAssembly call, turning its errors (and traps) into JpegLosslessError. */
function call(action) {
	if (!ready) throw new JpegLosslessError('jpeg-lossless-wasm is not loaded yet: call `await init()` (or `initSync`) first');
	try {
		return action();
	} catch (error) {
		if (error instanceof JpegLosslessError) throw error;
		const trap = typeof WebAssembly !== 'undefined' && error instanceof WebAssembly.RuntimeError;
		const message = trap ? `internal error in the decoder (${error.message})` : (error?.message ?? String(error));
		throw new JpegLosslessError(message, { cause: error });
	}
}

/**
 * Decodes a JPEG Lossless stream (from its SOI marker). `offset` / `length` select the stream inside `bytes`.
 * Returns the samples interleaved (RGBRGB... for colour), as Uint8Array for 2-8 bit precision and Uint16Array for
 * 9-16 bit.
 */
export function decode(bytes, { offset, length } = {}) {
	const input = view(bytes, offset, length);
	return call(() => {
		const decoded = wasmDecode(input);
		try {
			const bitsPerSample = decoded.bitsPerSample;
			return {
				width: decoded.width,
				height: decoded.height,
				components: decoded.components,
				bitsPerSample,
				data: bitsPerSample > 8 ? decoded.takeU16() : decoded.takeU8(),
			};
		} finally {
			decoded.free();
		}
	});
}

/** Reads the frame header without decoding: `{ width, height, components, bitsPerSample }`. */
export function readInfo(bytes, { offset, length } = {}) {
	const input = view(bytes, offset, length);
	return call(() => {
		const [width, height, components, bitsPerSample] = wasmInfo(input);
		return { width, height, components, bitsPerSample };
	});
}

/**
 * Drop-in replacement for `jpeg-lossless-decoder-js`'s `Decoder`: `new Decoder().decompress(buffer, offset, length)`
 * returns an ArrayBuffer, `decode(...)` a Uint8Array / Uint16Array. `numBytes` (1 or 2) forces the sample size,
 * as in the original.
 */
export class Decoder {
	constructor(buffer, numBytes) {
		this.buffer = buffer ?? null;
		this.numBytes = numBytes ?? 0;
	}

	decompress(buffer, offset, length) {
		return this.decode(buffer, offset, length).buffer;
	}

	decode(buffer, offset, length, numBytes) {
		const input = buffer ?? this.buffer;
		this.buffer = null;
		if (input == null) throw new JpegLosslessError('no input buffer');
		if (numBytes !== undefined) this.numBytes = numBytes;
		const { data } = decode(input, { offset, length });
		if (this.numBytes === 2 && data instanceof Uint8Array) return Uint16Array.from(data);
		if (this.numBytes === 1 && data instanceof Uint16Array) return Uint8Array.from(data, v => v & 0xff);
		return data;
	}
}

/** `jpeg.lossless.Decoder`, for code written against the old namespace object. */
export const lossless = { Decoder };
