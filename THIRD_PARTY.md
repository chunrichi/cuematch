# Third-party notices

CueMatch's application code is MIT-licensed (see `LICENSE`). The model
weights, model runtimes and OCR data are separate works with their own
licenses. They are downloaded to your machine by `npm run fetch:models` and
are not covered by CueMatch's MIT license.

## Model weights

| Work | Where it is used | License |
| --- | --- | --- |
| [Nemotron 3 Diarization](https://huggingface.co/nvidia/Nemotron-3-Diarization) ONNX export by [NealCaren](https://huggingface.co/NealCaren/Nemotron-3-Diarization-ONNX) | Speaker separation | OpenMDW License Agreement v1.1 · `licenses/NEMOTRON-OpenMDW-1.1.txt` |
| [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) · [timestamped ONNX export](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped) | Speech recognition | MIT · `licenses/WHISPER-MIT.txt` |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) and [chi_sim/eng traineddata](https://github.com/tesseract-ocr/tessdata_fast) | Optional screen-caption name recognition | Apache-2.0 |

The ONNX Runtime Web wasm files copied into `public/ort` come from the
[onnxruntime-web](https://github.com/microsoft/onnxruntime) distributions
bundled by transformers.js and are MIT-licensed.

## Runtime libraries

- [Transformers.js](https://github.com/huggingface/transformers.js) — Apache-2.0
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) — MIT
- [Tesseract.js](https://github.com/naptha/tesseract.js) and tesseract.js-core — Apache-2.0
- [React](https://react.dev) — MIT
- [Vite](https://vite.dev) — MIT
- [Lucide](https://lucide.dev) — ISC
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro) — MIT
- [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) by Guido Zuidhof — MIT (the license header is kept in the file)

For full dependency license texts, inspect the corresponding package in
`node_modules` after `npm install`.
