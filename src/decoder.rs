//! A JPEG Lossless (ITU-T T.81 Annex H, "Process 14") decoder.
//!
//! Only what DICOM needs: Huffman coding, predictors 1-7, precision 2-16 bits, 1-4 components (each with sampling
//! factors 1x1), interleaved or one scan per component, restart intervals and point transform. Lossy, arithmetic
//! and hierarchical JPEG are rejected with an error.
//!
//! The decoder never panics on bad input: every read is bounds-checked and every failure is an `Error`.

use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error(String);

impl Error {
    fn new(message: impl Into<String>) -> Self {
        Error(message.into())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

type Result<T> = std::result::Result<T, Error>;

/// Decoded samples, interleaved (`R G B R G B ...` for three components), row by row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Samples {
    /// Precision 2 to 8 bits.
    U8(Vec<u8>),
    /// Precision 9 to 16 bits.
    U16(Vec<u16>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub width: u16,
    pub height: u16,
    pub components: u8,
    /// Sample precision P from the frame header (2-16).
    pub bits_per_sample: u8,
    pub samples: Samples,
}

/// Frame information, read without decoding the pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Info {
    pub width: u16,
    pub height: u16,
    pub components: u8,
    pub bits_per_sample: u8,
}

const MAX_COMPONENTS: usize = 4;

/// One frame component (from SOF3).
#[derive(Clone, Copy)]
struct Component {
    id: u8,
}

struct Frame {
    precision: u8,
    width: u16,
    height: u16,
    components: Vec<Component>,
}

/// A Huffman table for lossless difference categories, with a lookup table for short codes.
#[derive(Clone)]
struct Huffman {
    /// Indexed by the next LOOKUP_BITS bits. 0: the code is longer (slow path). Otherwise bits 0-4 are the bits to
    /// consume; with FULL set, bits 16-31 are the whole difference (code and extra bits fit in LOOKUP_BITS), else
    /// bits 8-12 are the category and its extra bits still have to be read.
    lookup: Box<[u32; 1 << LOOKUP_BITS]>,
    /// One past the largest code of each length (1-16), left-aligned in 16 bits; -1 when there is none.
    maxcode: [i32; 18],
    /// `values[valoffset[l] + code]` is the value of a code of length l.
    valoffset: [i32; 17],
    values: [u8; 256],
}

const LOOKUP_BITS: u32 = 14;
const FULL: u32 = 1 << 5;

/// Section F.1.2.1.1 / H.1.2.2: `extra` is the `category` extra bits; values below 2^(t-1) are negative.
#[inline(always)]
fn extend(extra: u32, category: u32) -> i32 {
    let v = extra as i32;
    if v < 1 << (category - 1) {
        v - (1 << category) + 1
    } else {
        v
    }
}

impl Huffman {
    fn new(counts: &[u8; 16], values: &[u8]) -> Result<Huffman> {
        let mut lookup = Box::new([0u32; 1 << LOOKUP_BITS]);
        let mut maxcode = [-1i32; 18];
        let mut valoffset = [0i32; 17];
        let mut table_values = [0u8; 256];
        table_values[..values.len()].copy_from_slice(values);

        let mut code: u32 = 0;
        let mut k: usize = 0;
        for len in 1..=16u32 {
            let count = counts[len as usize - 1] as usize;
            if count > 0 {
                valoffset[len as usize] = k as i32 - code as i32;
                for _ in 0..count {
                    if code >= 1 << len {
                        return Err(Error::new("corrupt data: invalid Huffman table (code lengths overflow)"));
                    }
                    if len <= LOOKUP_BITS {
                        let shift = LOOKUP_BITS - len;
                        let first = (code << shift) as usize;
                        let category = values[k] as u32;
                        for (j, slot) in lookup[first..first + (1 << shift)].iter_mut().enumerate() {
                            *slot = if category == 0 {
                                FULL | len
                            } else if category == 16 {
                                // 32768; the arithmetic is modulo 2^16, so it is stored as 0x8000.
                                FULL | len | 0x8000 << 16
                            } else if category <= 16 && len + category <= LOOKUP_BITS {
                                let extra = (j as u32) >> (shift - category);
                                let diff = extend(extra, category) as u32 & 0xFFFF;
                                FULL | (len + category) | diff << 16
                            } else {
                                len | category << 8
                            };
                        }
                    }
                    code += 1;
                    k += 1;
                }
                maxcode[len as usize] = (code << (16 - len)) as i32;
            }
            code <<= 1;
        }
        maxcode[17] = i32::MAX; // stops the slow search
        Ok(Huffman { lookup, maxcode, valoffset, values: table_values })
    }
}

/// Reads entropy-coded bits: removes 0xFF00 stuffing, stops at markers and then supplies zero bits.
struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
    /// Bits, left-aligned (the next bit is bit 63).
    buffer: u64,
    count: u32,
    /// Real (not padding) bits left in the buffer; goes negative when a read uses padding.
    real: i64,
    /// Set once a marker (or the end of the data) has been reached.
    at_marker: bool,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8], pos: usize) -> Self {
        BitReader { data, pos, buffer: 0, count: 0, real: 0, at_marker: false }
    }

    /// Makes sure at least 32 bits are buffered (one difference needs at most 31).
    #[inline(always)]
    fn refill(&mut self) {
        if self.count < 32 {
            self.fill();
        }
    }

    #[inline(never)]
    fn fill(&mut self) {
        while self.count <= 56 {
            let mut byte = 0u8;
            if !self.at_marker {
                match self.data.get(self.pos) {
                    None => self.at_marker = true,
                    Some(&0xFF) => {
                        // 0xFF 0x00 is a stuffed 0xFF; 0xFF 0xFF... is fill before a marker; anything else is a marker.
                        let mut next = self.pos + 1;
                        while self.data.get(next) == Some(&0xFF) {
                            next += 1;
                        }
                        if self.data.get(next) == Some(&0x00) {
                            byte = 0xFF;
                            self.pos = next + 1;
                            self.real += 8;
                        } else {
                            self.at_marker = true;
                            self.pos = next - 1; // points at the 0xFF before the marker code (or past the end)
                        }
                    }
                    Some(&b) => {
                        byte = b;
                        self.pos += 1;
                        self.real += 8;
                    }
                }
            }
            self.buffer |= (byte as u64) << (56 - self.count);
            self.count += 8;
        }
    }

    #[inline(always)]
    fn peek(&self, n: u32) -> u32 {
        (self.buffer >> (64 - n)) as u32
    }

    #[inline(always)]
    fn consume(&mut self, n: u32) {
        self.buffer <<= n;
        self.count -= n;
        self.real -= n as i64;
    }


    /// Reads one difference (Section H.1.2.2): a Huffman-coded category, then that many extra bits. The result is
    /// only meaningful modulo 2^16. Needs at least 31 bits in the buffer.
    #[inline(always)]
    fn difference(&mut self, table: &Huffman) -> Result<i32> {
        let entry = table.lookup[self.peek(LOOKUP_BITS) as usize];
        if entry & FULL != 0 {
            self.consume(entry & 31);
            return Ok((entry >> 16) as i32);
        }
        let category = if entry != 0 {
            self.consume(entry & 31);
            (entry >> 8) & 31
        } else {
            self.slow_category(table)?
        };
        match category {
            0 => Ok(0),
            1..=15 => {
                let extra = self.peek(category);
                self.consume(category);
                Ok(extend(extra, category))
            }
            16 => Ok(32768),
            _ => Err(Error::new("corrupt data: invalid difference category")),
        }
    }

    #[cold]
    fn slow_category(&mut self, table: &Huffman) -> Result<u32> {
        let code16 = self.peek(16) as i32;
        let mut len = LOOKUP_BITS as usize + 1;
        while code16 >= table.maxcode[len] {
            len += 1;
        }
        if len > 16 {
            return Err(Error::new("corrupt data: invalid Huffman code"));
        }
        let code = code16 >> (16 - len);
        self.consume(len as u32);
        let index = table.valoffset[len] + code;
        Ok(table.values[(index as usize) & 0xFF] as u32)
    }

    /// Byte-aligns and discards buffered bits: the next read starts at `pos`.
    fn reset(&mut self) {
        self.buffer = 0;
        self.count = 0;
        self.real = 0;
        self.at_marker = false;
    }

    fn overrun(&self) -> bool {
        self.real < 0
    }
}

/// The output buffer, u8 or u16.
trait Sample: Copy + Default {
    fn from_u32(v: u32) -> Self;
    fn to_i32(self) -> i32;
}

impl Sample for u8 {
    #[inline(always)]
    fn from_u32(v: u32) -> Self {
        v as u8
    }
    #[inline(always)]
    fn to_i32(self) -> i32 {
        self as i32
    }
}

impl Sample for u16 {
    #[inline(always)]
    fn from_u32(v: u32) -> Self {
        v as u16
    }
    #[inline(always)]
    fn to_i32(self) -> i32 {
        self as i32
    }
}

struct Scan {
    /// Index into the frame components, and the Huffman table, for each scan component.
    components: Vec<(usize, usize)>,
    predictor: u8,
    point_transform: u8,
}

struct Parser<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn u8(&mut self) -> Result<u8> {
        let b = *self.data.get(self.pos).ok_or_else(truncated)?;
        self.pos += 1;
        Ok(b)
    }

    fn u16(&mut self) -> Result<u16> {
        Ok(((self.u8()? as u16) << 8) | self.u8()? as u16)
    }

    /// Reads a marker segment's length and returns its body.
    fn segment(&mut self) -> Result<&'a [u8]> {
        let length = self.u16()? as usize;
        if length < 2 {
            return Err(Error::new("corrupt data: marker segment length < 2"));
        }
        let body = self.data.get(self.pos..self.pos + length - 2).ok_or_else(truncated)?;
        self.pos += length - 2;
        Ok(body)
    }

    /// Finds the next marker: skips anything that is not 0xFF followed by a marker code.
    fn next_marker(&mut self) -> Option<u8> {
        while self.pos + 1 < self.data.len() {
            if self.data[self.pos] == 0xFF {
                let code = self.data[self.pos + 1];
                if code != 0x00 && code != 0xFF {
                    self.pos += 2;
                    return Some(code);
                }
            }
            self.pos += 1;
        }
        self.pos = self.data.len();
        None
    }
}

fn truncated() -> Error {
    Error::new("truncated data: the JPEG stream ends early")
}

const SOI: u8 = 0xD8;
const EOI: u8 = 0xD9;
const SOS: u8 = 0xDA;
const DHT: u8 = 0xC4;
const DRI: u8 = 0xDD;
const DNL: u8 = 0xDC;
const DAC: u8 = 0xCC;
const SOF3: u8 = 0xC3;

fn parse_frame(body: &[u8]) -> Result<Frame> {
    if body.len() < 6 {
        return Err(Error::new("corrupt data: frame header too short"));
    }
    let precision = body[0];
    let height = u16::from_be_bytes([body[1], body[2]]);
    let width = u16::from_be_bytes([body[3], body[4]]);
    let count = body[5] as usize;
    if !(2..=16).contains(&precision) {
        return Err(Error::new(format!("unsupported sample precision {precision} (lossless JPEG allows 2 to 16)")));
    }
    if count == 0 || count > MAX_COMPONENTS {
        return Err(Error::new(format!("unsupported component count {count}")));
    }
    if body.len() != 6 + 3 * count {
        return Err(Error::new("corrupt data: frame header length does not match its component count"));
    }
    if width == 0 {
        return Err(Error::new("corrupt data: image width is 0"));
    }
    if height == 0 {
        return Err(Error::new("unsupported: image height 0 (set by a DNL marker)"));
    }
    let mut components = Vec::with_capacity(count);
    for c in body[6..].chunks_exact(3) {
        if c[1] != 0x11 {
            return Err(Error::new(format!(
                "unsupported sampling factors {}x{} (only 1x1 is supported)",
                c[1] >> 4,
                c[1] & 15
            )));
        }
        if components.iter().any(|x: &Component| x.id == c[0]) {
            return Err(Error::new("corrupt data: duplicate component id"));
        }
        components.push(Component { id: c[0] });
    }
    Ok(Frame { precision, width, height, components })
}

fn parse_huffman(body: &[u8], tables: &mut [Option<Huffman>; 4]) -> Result<()> {
    let mut rest = body;
    while !rest.is_empty() {
        if rest.len() < 17 {
            return Err(Error::new("corrupt data: Huffman table too short"));
        }
        let class = rest[0] >> 4;
        let id = (rest[0] & 15) as usize;
        if class > 1 || id > 3 {
            return Err(Error::new("corrupt data: invalid Huffman table class or id"));
        }
        let mut counts = [0u8; 16];
        counts.copy_from_slice(&rest[1..17]);
        let total: usize = counts.iter().map(|&c| c as usize).sum();
        if total > 256 || rest.len() < 17 + total {
            return Err(Error::new("corrupt data: invalid Huffman table length"));
        }
        let values = &rest[17..17 + total];
        // Lossless uses only "DC" tables (class 0); AC tables are parsed for validity and ignored.
        if class == 0 {
            tables[id] = Some(Huffman::new(&counts, values)?);
        }
        rest = &rest[17 + total..];
    }
    Ok(())
}

fn parse_scan(body: &[u8], frame: &Frame, tables: &[Option<Huffman>; 4]) -> Result<Scan> {
    let count = *body.first().ok_or_else(|| Error::new("corrupt data: empty scan header"))? as usize;
    if count == 0 || count > frame.components.len() || body.len() != 1 + 2 * count + 3 {
        return Err(Error::new("corrupt data: invalid scan header"));
    }
    let mut components = Vec::with_capacity(count);
    for c in body[1..1 + 2 * count].chunks_exact(2) {
        let index = frame
            .components
            .iter()
            .position(|x| x.id == c[0])
            .ok_or_else(|| Error::new("corrupt data: scan uses an unknown component"))?;
        if components.iter().any(|&(i, _)| i == index) {
            return Err(Error::new("corrupt data: component repeated in a scan"));
        }
        let table = (c[1] >> 4) as usize;
        if table > 3 || tables[table].is_none() {
            return Err(Error::new("corrupt data: scan uses an undefined Huffman table"));
        }
        components.push((index, table));
    }
    let tail = &body[1 + 2 * count..];
    let predictor = tail[0];
    let point_transform = tail[2] & 15;
    if !(1..=7).contains(&predictor) {
        return Err(Error::new(format!("unsupported predictor {predictor} (lossless JPEG uses 1 to 7)")));
    }
    if point_transform >= frame.precision {
        return Err(Error::new("corrupt data: point transform is not below the precision"));
    }
    Ok(Scan { components, predictor, point_transform })
}

/// Reads the frame header without decoding pixels.
pub fn read_info(data: &[u8]) -> Result<Info> {
    let mut parser = start(data)?;
    loop {
        let marker = parser.next_marker().ok_or_else(truncated)?;
        match marker {
            SOF3 => {
                let frame = parse_frame(parser.segment()?)?;
                return Ok(Info {
                    width: frame.width,
                    height: frame.height,
                    components: frame.components.len() as u8,
                    bits_per_sample: frame.precision,
                });
            }
            0xC0..=0xCF if marker != DHT && marker != DAC && marker != 0xC8 => return Err(unsupported_frame(marker)),
            SOS | EOI => return Err(Error::new("corrupt data: no frame header before the scan")),
            0xD0..=0xD7 | 0x01 => {}
            _ => {
                parser.segment()?;
            }
        }
    }
}

fn start(data: &[u8]) -> Result<Parser<'_>> {
    if data.len() < 2 || data[0] != 0xFF || data[1] != SOI {
        return Err(Error::new("not a JPEG stream (no SOI marker at the start)"));
    }
    Ok(Parser { data, pos: 2 })
}

fn unsupported_frame(marker: u8) -> Error {
    let kind = match marker {
        0xC0 => "baseline (lossy)",
        0xC1 => "extended sequential (lossy)",
        0xC2 => "progressive (lossy)",
        0xC5..=0xC7 => "hierarchical",
        _ => "arithmetic-coded",
    };
    Error::new(format!("not a lossless JPEG: the frame is {kind} (SOF{}); only SOF3 is supported", marker - 0xC0))
}

/// Decodes a JPEG Lossless stream.
pub fn decode(data: &[u8]) -> Result<Image> {
    let info = read_info(data)?;
    if info.bits_per_sample <= 8 {
        decode_as::<u8>(data).map(|samples| Image::new(info, Samples::U8(samples)))
    } else {
        decode_as::<u16>(data).map(|samples| Image::new(info, Samples::U16(samples)))
    }
}

impl Image {
    fn new(info: Info, samples: Samples) -> Image {
        Image {
            width: info.width,
            height: info.height,
            components: info.components,
            bits_per_sample: info.bits_per_sample,
            samples,
        }
    }
}

fn decode_as<T: Sample>(data: &[u8]) -> Result<Vec<T>> {
    let mut parser = start(data)?;
    let mut tables: [Option<Huffman>; 4] = [None, None, None, None];
    let mut restart_interval: u16 = 0;
    let mut frame: Option<Frame> = None;
    let mut output: Vec<T> = Vec::new();
    let mut done = [false; MAX_COMPONENTS];

    loop {
        let Some(marker) = parser.next_marker() else {
            break;
        };
        match marker {
            SOF3 => {
                if frame.is_some() {
                    return Err(Error::new("corrupt data: more than one frame header"));
                }
                frame = Some(parse_frame(parser.segment()?)?);
            }
            0xC0..=0xCF if marker != DHT && marker != DAC && marker != 0xC8 => return Err(unsupported_frame(marker)),
            DAC => return Err(Error::new("unsupported: arithmetic coding")),
            DHT => parse_huffman(parser.segment()?, &mut tables)?,
            DRI => {
                let body = parser.segment()?;
                if body.len() != 2 {
                    return Err(Error::new("corrupt data: invalid restart interval segment"));
                }
                restart_interval = u16::from_be_bytes([body[0], body[1]]);
            }
            SOS => {
                let f = frame.as_ref().ok_or_else(|| Error::new("corrupt data: scan before the frame header"))?;
                let scan = parse_scan(parser.segment()?, f, &tables)?;
                let ncomp = f.components.len();
                let samples = f.width as usize * f.height as usize * ncomp;
                if output.is_empty() {
                    // Each sample takes at least one bit, so a short stream cannot be a huge image: this stops a
                    // corrupt header from making a large allocation.
                    let scan_samples = f.width as usize * f.height as usize * scan.components.len();
                    if scan_samples > (data.len() - parser.pos).saturating_mul(8) {
                        return Err(truncated());
                    }
                    output
                        .try_reserve_exact(samples)
                        .map_err(|_| Error::new("out of memory for the decoded image"))?;
                    output.resize(samples, T::default());
                }
                let end = decode_scan(data, parser.pos, f, &scan, &tables, restart_interval, &mut output)?;
                for &(i, _) in &scan.components {
                    done[i] = true;
                }
                parser.pos = end;
                if done[..ncomp].iter().all(|&d| d) {
                    return Ok(output);
                }
            }
            EOI => break,
            DNL => {
                parser.segment()?;
            }
            0xD0..=0xD7 | 0x01 => {} // stray RSTn / TEM: no segment
            _ => {
                parser.segment()?; // APPn, COM, DQT, ...
            }
        }
    }
    if frame.is_none() {
        return Err(Error::new("corrupt data: no frame header"));
    }
    Err(Error::new("truncated data: the image has no complete scan"))
}

/// Decodes one scan into `output` (interleaved, `frame.components.len()` samples per pixel). Returns the position
/// after the entropy-coded data.
fn decode_scan<T: Sample>(
    data: &[u8],
    pos: usize,
    frame: &Frame,
    scan: &Scan,
    tables: &[Option<Huffman>; 4],
    restart_interval: u16,
    output: &mut [T],
) -> Result<usize> {
    let width = frame.width as usize;
    let height = frame.height as usize;
    let stride = frame.components.len();
    let row_len = width * stride;
    let pt = scan.point_transform as u32;
    let initial = 1i32 << (frame.precision as u32 - pt - 1);
    let mut reader = BitReader::new(data, pos);

    // Up to 4 (component offset, table) pairs, without bounds checks in the loop.
    let n = scan.components.len();
    let mut offsets = [0usize; MAX_COMPONENTS];
    for (k, &(index, _)) in scan.components.iter().enumerate() {
        offsets[k] = index;
    }
    let huff = scan
        .components
        .iter()
        .map(|&(_, t)| tables[t].as_ref().ok_or_else(|| Error::new("corrupt data: undefined Huffman table")))
        .collect::<Result<Vec<&Huffman>>>()?;

    let interval = restart_interval as usize; // pixels (MCUs) per restart interval; 0 = none
    let mut expected_rst = 0u8;

    if interval % width == 0 {
        // Restarts (if any) fall on row starts, as T.81 H.1.1 requires: decode row by row.
        let rows_per_interval = if interval == 0 { usize::MAX } else { interval / width };
        let mut rows_left = rows_per_interval;
        for y in 0..height {
            let mut first_row = y == 0;
            if rows_left == 0 {
                expect_restart(&mut reader, &mut expected_rst)?;
                rows_left = rows_per_interval;
                first_row = true;
            }
            rows_left -= 1;
            let (before, rest) = output.split_at_mut(y * row_len);
            let row = &mut rest[..row_len];
            if first_row {
                decode_first_row(&mut reader, row, stride, &offsets[..n], &huff, initial)?;
            } else {
                let above = &before[before.len() - row_len..];
                match scan.predictor {
                    1 => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |a, _, _| a)?,
                    2 => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |_, b, _| b)?,
                    3 => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |_, _, c| c)?,
                    4 => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |a, b, c| a + b - c)?,
                    5 => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |a, b, c| a + ((b - c) >> 1))?,
                    6 => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |a, b, c| b + ((a - c) >> 1))?,
                    _ => decode_row(&mut reader, row, above, stride, &offsets[..n], &huff, |a, b, _| (a + b) >> 1)?,
                }
            }
            if reader.overrun() {
                return Err(truncated());
            }
        }
    } else {
        // Restarts inside rows (not allowed by T.81, but decoded anyway): sample by sample. After a restart, the
        // rest of that row is predicted like a first row.
        let mut to_restart = interval;
        let mut first_row = 0usize;
        let mut first_x = 0usize;
        for y in 0..height {
            let row = y * row_len;
            for x in 0..width {
                if to_restart == 0 {
                    expect_restart(&mut reader, &mut expected_rst)?;
                    to_restart = interval;
                    first_row = y;
                    first_x = x;
                }
                to_restart -= 1;
                for k in 0..n {
                    reader.refill();
                    let diff = reader.difference(huff[k])?;
                    let i = row + x * stride + offsets[k];
                    let prediction = if y == first_row {
                        if x == first_x {
                            initial
                        } else {
                            output[i - stride].to_i32()
                        }
                    } else if x == 0 {
                        output[i - row_len].to_i32()
                    } else {
                        predict(
                            scan.predictor,
                            output[i - stride].to_i32(),
                            output[i - row_len].to_i32(),
                            output[i - row_len - stride].to_i32(),
                        )
                    };
                    output[i] = T::from_u32((prediction + diff) as u32);
                }
            }
            if reader.overrun() {
                return Err(truncated());
            }
        }
    }

    if pt > 0 {
        for y in 0..height {
            for x in 0..width {
                for &c in &offsets[..n] {
                    let i = y * row_len + x * stride + c;
                    output[i] = T::from_u32(((output[i].to_i32() as u32) << pt) & 0xFFFF);
                }
            }
        }
    }

    // Skip to the marker that ends the scan.
    let mut end = reader.pos;
    if !reader.at_marker {
        let mut p = Parser { data, pos: end };
        if p.next_marker().is_some() {
            end = p.pos - 2;
        } else {
            end = data.len();
        }
    }
    Ok(end)
}

/// Table H.1.
fn predict(predictor: u8, a: i32, b: i32, c: i32) -> i32 {
    match predictor {
        1 => a,
        2 => b,
        3 => c,
        4 => a + b - c,
        5 => a + ((b - c) >> 1),
        6 => b + ((a - c) >> 1),
        _ => (a + b) >> 1,
    }
}

/// The first row of a scan or restart interval: the first sample is predicted from 2^(P-Pt-1), the others from
/// the sample to the left.
#[inline(always)]
fn decode_first_row<T: Sample>(
    reader: &mut BitReader,
    row: &mut [T],
    stride: usize,
    offsets: &[usize],
    huff: &[&Huffman],
    initial: i32,
) -> Result<()> {
    for (&c, &table) in offsets.iter().zip(huff) {
        reader.refill();
        let diff = reader.difference(table)?;
        row[c] = T::from_u32((initial + diff) as u32);
    }
    for x in (stride..row.len()).step_by(stride) {
        for (&c, &table) in offsets.iter().zip(huff) {
            reader.refill();
            let diff = reader.difference(table)?;
            row[x + c] = T::from_u32((row[x + c - stride].to_i32() + diff) as u32);
        }
    }
    Ok(())
}

/// A row after the first: the first sample is predicted from the one above, the others with `predict(a, b, c)`
/// (left, above, above-left).
#[inline(always)]
fn decode_row<T: Sample>(
    reader: &mut BitReader,
    row: &mut [T],
    above: &[T],
    stride: usize,
    offsets: &[usize],
    huff: &[&Huffman],
    predict: impl Fn(i32, i32, i32) -> i32,
) -> Result<()> {
    for (&c, &table) in offsets.iter().zip(huff) {
        reader.refill();
        let diff = reader.difference(table)?;
        row[c] = T::from_u32((above[c].to_i32() + diff) as u32);
    }
    for x in (stride..row.len()).step_by(stride) {
        for (&c, &table) in offsets.iter().zip(huff) {
            reader.refill();
            let diff = reader.difference(table)?;
            let i = x + c;
            let p = predict(row[i - stride].to_i32(), above[i].to_i32(), above[i - stride].to_i32());
            row[i] = T::from_u32((p + diff) as u32);
        }
    }
    Ok(())
}

fn expect_restart(reader: &mut BitReader, expected: &mut u8) -> Result<()> {
    if reader.overrun() {
        return Err(truncated());
    }
    reader.reset();
    let mut p = Parser { data: reader.data, pos: reader.pos };
    match p.next_marker() {
        Some(m @ 0xD0..=0xD7) => {
            if m - 0xD0 != *expected {
                return Err(Error::new(format!("corrupt data: found RST{} where RST{} was expected", m - 0xD0, expected)));
            }
            *expected = (*expected + 1) & 7;
            reader.pos = p.pos;
            Ok(())
        }
        Some(_) | None => Err(Error::new("corrupt data: missing restart marker")),
    }
}
