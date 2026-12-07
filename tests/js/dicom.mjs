// Pulls the first JPEG stream (frame) out of a DICOM file from testdata/: from the first SOI to the EOI after it.
// (0xFF 0xD9 cannot occur inside entropy-coded data, which stuffs 0xFF bytes.)
import { readFileSync } from 'node:fs';

export function jpegFromDicom(path) {
	const b = readFileSync(path);
	const start = b.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
	const end = b.indexOf(Buffer.from([0xff, 0xd9]), start);
	return new Uint8Array(b.buffer, b.byteOffset + start, end + 2 - start);
}
