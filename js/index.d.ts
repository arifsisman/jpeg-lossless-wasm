/** Every error this package throws (bad input, unsupported stream, module not loaded). */
export class JpegLosslessError extends Error {
	constructor(message: string, options?: { cause?: unknown });
}

export type WasmInput = string | URL | Request | Response | BufferSource | WebAssembly.Module;
export type Bytes = ArrayBuffer | SharedArrayBuffer | ArrayBufferView;

/** Loads the WebAssembly module once. Not needed in Node (the `node` export condition loads it synchronously). */
export default function init(input?: WasmInput | Promise<WasmInput>): Promise<void>;
export function init(input?: WasmInput | Promise<WasmInput>): Promise<void>;
export function initSync(module: BufferSource | WebAssembly.Module): void;
export function isReady(): boolean;

export interface Range {
	/** Byte offset of the JPEG stream (its SOI marker) in the input. Default 0. */
	offset?: number;
	/** Length of the stream in bytes. Default: to the end of the input. */
	length?: number;
}

export interface Info {
	width: number;
	height: number;
	/** 1 (grayscale) to 4. */
	components: number;
	/** Sample precision P from the frame header, 2-16. */
	bitsPerSample: number;
}

export interface DecodedImage extends Info {
	/**
	 * Samples, row by row, interleaved for several components (RGBRGB...). Uint8Array for 2-8 bit precision,
	 * Uint16Array for 9-16 bit. Values are unsigned: apply DICOM PixelRepresentation (signed data) yourself.
	 */
	data: Uint8Array | Uint16Array;
}

export function decode(bytes: Bytes, range?: Range): DecodedImage;
export function readInfo(bytes: Bytes, range?: Range): Info;

/** Drop-in replacement for `jpeg-lossless-decoder-js`'s `Decoder`. */
export class Decoder {
	constructor(buffer?: ArrayBuffer | null, numBytes?: number);
	buffer: ArrayBuffer | null;
	numBytes: number;
	decompress(buffer: Bytes, offset?: number, length?: number): ArrayBuffer;
	decode(buffer?: Bytes, offset?: number, length?: number, numBytes?: number): Uint8Array | Uint16Array;
}

export const lossless: { Decoder: typeof Decoder };
