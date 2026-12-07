use wasm_bindgen::prelude::*;

/// Decodes a JPEG (lossless or not) stream. Returns the raw samples:
/// 8-bit as bytes, 16-bit as little-endian u16 bytes (same layout as
/// jpeg-lossless-decoder-js's output ArrayBuffer).
#[wasm_bindgen]
pub fn decode(bytes: &[u8]) -> Result<Vec<u8>, JsError> {
    let mut decoder = jpeg_decoder::Decoder::new(bytes);
    let pixels = decoder.decode().map_err(|e| JsError::new(&e.to_string()))?;
    Ok(pixels)
}

#[wasm_bindgen]
pub fn info(bytes: &[u8]) -> Result<Vec<u32>, JsError> {
    let mut decoder = jpeg_decoder::Decoder::new(bytes);
    decoder.read_info().map_err(|e| JsError::new(&e.to_string()))?;
    let i = decoder.info().unwrap();
    Ok(vec![i.width as u32, i.height as u32, i.pixel_format.pixel_bytes() as u32])
}
