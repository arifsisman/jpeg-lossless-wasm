### Node v22.22.3, arm64

| sample | image | stream KB | jpeg-lossless-decoder-js ms | jpeg-lossless-wasm ms | speedup | copy in ms | copy out ms | same output |
|---|---|--:|--:|--:|--:|--:|--:|---|
| sel1-8bit | 512×512 8-bit | 72 | 8.15 | 1.56 | 5.2x | 0.00 | 0.01 | yes |
| sel1-rgb | 3072×2048×3 8-bit | 4572 | 945 | 109 | 8.7x | 0.10 | 0.60 | yes |
| sel1 | 256×256 16-bit | 48 | 3.25 | 0.48 | 6.8x | 0.00 | 0.00 | yes |
| sel2 | 256×256 16-bit | 45 | 3.36 | 0.47 | 7.2x | 0.00 | 0.00 | yes |
| sel3 | 256×256 16-bit | 49 | 3.31 | 0.49 | 6.7x | 0.00 | 0.00 | yes |
| sel4 | 256×256 16-bit | 45 | 4.31 | 0.47 | 9.2x | 0.00 | 0.00 | yes |
| sel5 | 256×256 16-bit | 45 | 4.14 | 0.46 | 8.9x | 0.00 | 0.00 | yes |
| sel6 | 256×256 16-bit | 44 | 4.01 | 0.46 | 8.7x | 0.00 | 0.00 | yes |
| sel7 | 256×256 16-bit | 44 | 4.59 | 0.47 | 9.8x | 0.00 | 0.00 | yes |
| synthetic CT 512² 12-bit p1 | 512×512 12-bit | 214 | 12.5 | 1.69 | 7.4x | 0.00 | 0.02 | yes |
| synthetic CR 3000² 16-bit p1 | 3000×3000 16-bit | 11320 | 467 | 68.3 | 6.8x | 0.25 | 0.58 | yes |
| synthetic CR 3000² 16-bit p7 | 3000×3000 16-bit | 11060 | 649 | 69.3 | 9.4x | 0.24 | 0.62 | yes |
| synthetic DX 3000² 12-bit p1 restart | 3000×3000 12-bit | 6947 | 411 | 61.7 | 6.7x | 0.15 | 0.58 | n/a (restarts) |
