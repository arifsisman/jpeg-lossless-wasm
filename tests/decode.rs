//! Native tests of the decoder: the sample files against jpeg-decoder's lossless path, the synthetic fixtures
//! against their raw samples, and a fuzz-like run that checks that damaged input never panics.

use jpeg_lossless_wasm::{decode_image, read_info, Samples};
use std::fs;
use std::panic;
use std::path::Path;

fn jpeg_from_dicom(bytes: &[u8]) -> &[u8] {
    let start = bytes.windows(3).position(|w| w == [0xFF, 0xD8, 0xFF]).expect("SOI");
    // The first frame: 0xFF 0xD9 cannot occur inside entropy-coded data.
    let end = start + bytes[start..].windows(2).position(|w| w == [0xFF, 0xD9]).expect("EOI") + 2;
    &bytes[start..end]
}

fn samples() -> Vec<(String, Vec<u8>)> {
    let mut files: Vec<_> = fs::read_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "dcm"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| (p.file_name().unwrap().to_string_lossy().into_owned(), jpeg_from_dicom(&fs::read(&p).unwrap()).to_vec()))
        .collect()
}

fn synthetic() -> Vec<(String, Vec<u8>, Vec<u8>)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata/synthetic");
    let mut files: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "jpg"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            (name, fs::read(&p).unwrap(), fs::read(p.with_extension("raw")).unwrap())
        })
        .collect()
}

fn bytes(samples: &Samples) -> Vec<u8> {
    match samples {
        Samples::U8(v) => v.clone(),
        Samples::U16(v) => v.iter().flat_map(|s| s.to_le_bytes()).collect(),
    }
}

#[test]
fn sample_files_match_jpeg_decoder() {
    let files = samples();
    assert_eq!(files.len(), 9);
    for (name, jpg) in files {
        let image = decode_image(&jpg).unwrap_or_else(|e| panic!("{name}: {e}"));
        let expected = jpeg_decoder::Decoder::new(&jpg[..]).decode().unwrap();
        // jpeg-decoder writes u16 in native byte order; the tests run on little-endian machines.
        assert_eq!(bytes(&image.samples), expected, "{name}");
        let info = read_info(&jpg).unwrap();
        assert_eq!((info.width, info.height), (image.width, image.height));
    }
}

#[test]
fn synthetic_fixtures_decode_exactly() {
    let files = synthetic();
    assert!(files.len() >= 5);
    for (name, jpg, raw) in files {
        let image = decode_image(&jpg).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(bytes(&image.samples), raw, "{name}");
    }
}

#[test]
fn truncated_streams_are_errors() {
    for (name, jpg) in samples() {
        // About 150 cut points per file, and the last bytes before EOI.
        let cuts = (0..jpg.len() - 2).step_by(jpg.len() / 150 + 1).chain(jpg.len() - 6..jpg.len() - 2);
        for end in cuts {
            assert!(decode_image(&jpg[..end]).is_err(), "{name} cut at {end}");
        }
    }
}

/// Damaged copies of every stream: decoding may fail, but must not panic (a panic is a trap in WebAssembly).
#[test]
fn damaged_streams_never_panic() {
    let mut seeds: Vec<Vec<u8>> = synthetic().into_iter().map(|(_, jpg, _)| jpg).collect();
    seeds.extend(samples().into_iter().filter(|(_, j)| j.len() < 200_000).map(|(_, j)| j));
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut random = move |n: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % n as u64) as usize
    };
    let iterations = std::env::var("FUZZ_ITERATIONS").ok().and_then(|v| v.parse().ok()).unwrap_or(20_000);
    let mut failures = 0;
    for i in 0..iterations {
        let mut input = seeds[i % seeds.len()].clone();
        for _ in 0..1 + random(6) {
            let at = if random(2) == 0 { random(input.len().min(200)) } else { random(input.len()) };
            match random(8) {
                0 => input[at] = 0xFF,
                1 => input.truncate(at.max(2)),
                2 => input.insert(at, random(256) as u8),
                3 if input.len() > 3 => {
                    input.remove(at.min(input.len() - 1));
                }
                _ => input[at] = random(256) as u8,
            }
        }
        let result = panic::catch_unwind(|| {
            let _ = read_info(&input);
            decode_image(&input).is_err()
        });
        match result {
            Ok(true) => failures += 1,
            Ok(false) => {}
            Err(_) => panic!("panic on iteration {i}, input {:02x?}", &input[..input.len().min(400)]),
        }
    }
    assert!(failures > iterations / 10, "only {failures} of {iterations} damaged inputs failed");
}
