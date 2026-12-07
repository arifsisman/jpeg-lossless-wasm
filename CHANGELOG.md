# Changelog

## 0.1.0

First release.

- `decode(bytes, { offset, length })` → `{ width, height, components, bitsPerSample, data }` and `readInfo()`, for
  JPEG Lossless (ITU-T T.81 Process 14) streams: DICOM transfer syntaxes 1.2.840.10008.1.2.4.57 and .70.
- 2 to 16-bit precision, predictors 1 to 7, 1 to 4 components, point transform, restart intervals, one scan per
  component.
- `Decoder` / `lossless.Decoder`: a drop-in replacement for `jpeg-lossless-decoder-js` (`decompress()`, `decode()`,
  `numBytes`), with identical output on its test files, 5 to 11x faster.
- Every error is a `JpegLosslessError`; truncated and corrupt streams never crash the decoder (fuzz-tested).
- Own lossless-only decoder in Rust (no `jpeg-decoder` dependency): 20 KB of WebAssembly (gzip).
