// Type check of the public declarations: npx tsc -p tests/js/tsconfig.json
import init, { decode, readInfo, Decoder, lossless, JpegLosslessError, type DecodedImage, type Info } from '../../js/index.js';

await init();
const image: DecodedImage = decode(new Uint8Array(), { offset: 0, length: 0 });
const samples: Uint8Array | Uint16Array = image.data;
const info: Info = readInfo(new ArrayBuffer(0));
const buffer: ArrayBuffer = new Decoder().decompress(new ArrayBuffer(0), 0, 0);
const typed: Uint8Array | Uint16Array = new lossless.Decoder(null, 2).decode(new ArrayBuffer(0));
const error: JpegLosslessError = new JpegLosslessError('x');
console.log(samples.length, info.bitsPerSample, buffer.byteLength, typed.length, error.name);
