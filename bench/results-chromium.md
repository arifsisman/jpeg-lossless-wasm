### Chromium 156 (Claude desktop browser pane, V8), Apple Silicon Mac

| sample | image | stream KB | jpeg-lossless-decoder-js ms | jpeg-lossless-wasm ms | speedup | copy in ms | copy out ms | same output |
|---|---|--:|--:|--:|--:|--:|--:|---|
| sel1-8bit | 512×512 8-bit | 72 | 10.2 | 1.56 | 6.6x | 0.00 | 0.02 | yes |
| sel1-rgb | 3072×2048×3 8-bit | 4572 | 969 | 110 | 8.8x | 0.10 | 2.10 | yes |
| sel1 | 256×256 16-bit | 48 | 3.46 | 0.46 | 7.5x | 0.00 | 0.01 | yes |
| sel2 | 256×256 16-bit | 45 | 3.43 | 0.41 | 8.4x | 0.00 | 0.01 | yes |
| sel3 | 256×256 16-bit | 49 | 3.57 | 0.42 | 8.5x | 0.00 | 0.01 | yes |
| sel4 | 256×256 16-bit | 45 | 4.62 | 0.46 | 10.2x | 0.00 | 0.01 | yes |
| sel5 | 256×256 16-bit | 45 | 4.57 | 0.44 | 10.3x | 0.00 | 0.01 | yes |
| sel6 | 256×256 16-bit | 44 | 4.56 | 0.46 | 10.0x | 0.00 | 0.01 | yes |
| sel7 | 256×256 16-bit | 44 | 4.86 | 0.43 | 11.2x | 0.00 | 0.01 | yes |
| synthetic CT 512² 12-bit p1 | 512×512 12-bit | 214 | 13.5 | 1.69 | 8.0x | 0.00 | 0.04 | yes |
| synthetic CR 3000² 16-bit p1 | 3000×3000 16-bit | 11320 | 509 | 66.1 | 7.7x | 0.24 | 2.10 | yes |
| synthetic CR 3000² 16-bit p7 | 3000×3000 16-bit | 11060 | 666 | 62.1 | 10.7x | 0.24 | 1.98 | yes |
| synthetic DX 3000² 12-bit p1 restart | 3000×3000 12-bit | 6947 | 467 | 65.0 | 7.2x | 0.16 | 2.06 | n/a (restarts) |
