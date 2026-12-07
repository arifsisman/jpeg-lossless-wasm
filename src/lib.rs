//! jpeg-lossless-wasm: a JPEG Lossless (Process 14) decoder for DICOM, compiled to WebAssembly.
//!
//! The decoder itself is in `decoder.rs` and has no WebAssembly dependency; this file is the JavaScript binding.

pub mod decoder;

use wasm_bindgen::prelude::*;

pub use decoder::{decode as decode_image, read_info, Error, Image, Info, Samples};

/// A decoded image. The JavaScript wrapper reads the fields, takes the samples and frees it.
#[wasm_bindgen]
pub struct Decoded {
    image: Image,
}

#[wasm_bindgen]
impl Decoded {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.image.width as u32
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.image.height as u32
    }

    #[wasm_bindgen(getter)]
    pub fn components(&self) -> u32 {
        self.image.components as u32
    }

    #[wasm_bindgen(getter, js_name = bitsPerSample)]
    pub fn bits_per_sample(&self) -> u32 {
        self.image.bits_per_sample as u32
    }

    /// The samples as a `Uint8Array` (precision <= 8), copied out of WebAssembly memory. Empty after the first call.
    #[wasm_bindgen(js_name = takeU8)]
    pub fn take_u8(&mut self) -> Vec<u8> {
        match &mut self.image.samples {
            Samples::U8(v) => std::mem::take(v),
            Samples::U16(_) => Vec::new(),
        }
    }

    /// The samples as a `Uint16Array` (precision > 8), copied out of WebAssembly memory. Empty after the first call.
    #[wasm_bindgen(js_name = takeU16)]
    pub fn take_u16(&mut self) -> Vec<u16> {
        match &mut self.image.samples {
            Samples::U16(v) => std::mem::take(v),
            Samples::U8(_) => Vec::new(),
        }
    }
}

/// Decodes a JPEG Lossless stream (SOI ... EOI).
#[wasm_bindgen]
pub fn decode(bytes: &[u8]) -> Result<Decoded, JsError> {
    decoder::decode(bytes).map(|image| Decoded { image }).map_err(|e| JsError::new(&e.to_string()))
}

/// Reads the frame header: `[width, height, components, bitsPerSample]`.
#[wasm_bindgen]
pub fn info(bytes: &[u8]) -> Result<Vec<u32>, JsError> {
    let i = decoder::read_info(bytes).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(vec![i.width as u32, i.height as u32, i.components as u32, i.bits_per_sample as u32])
}
