#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Model files are intentionally not committed. This script recreates the local
# model folder from public mirrors. Set HF_ENDPOINT if you prefer a different
# mirror (or https://huggingface.co when it is reachable).
HF="${HF_ENDPOINT:-https://hf-mirror.com}"
DIAR="$HF/NealCaren/Nemotron-3-Diarization-ONNX/resolve/main"
WHISPER="$HF/onnx-community/whisper-large-v3-turbo_timestamped/resolve/main"

mkdir -p public/models/nemotron public/models/whisper-large-v3-turbo_timestamped/onnx

echo "\n[1/4] Speaker segmentation model (Nemotron 3, ~103 MB)"
./scripts/fetch-large.sh "$DIAR/step_int8.onnx" public/models/nemotron/step_int8.onnx 16
for f in embed.onnx mel_filters.bin silence_embeds.bin; do
  [ -f "public/models/nemotron/$f" ] || curl -L --fail --retry 4 -sS -o "public/models/nemotron/$f" "$DIAR/$f"
done

echo "\n[2/4] Whisper large-v3-turbo, timestamped and q4f16 (~543 MB)"
for f in config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json vocab.json merges.txt normalizer.json added_tokens.json special_tokens_map.json quantize_config.json; do
  [ -f "public/models/whisper-large-v3-turbo_timestamped/$f" ] || curl -L --fail --retry 4 -sS -o "public/models/whisper-large-v3-turbo_timestamped/$f" "$WHISPER/$f"
done
./scripts/fetch-large.sh "$WHISPER/onnx/encoder_model_q4f16.onnx" public/models/whisper-large-v3-turbo_timestamped/onnx/encoder_model_q4f16.onnx 24
./scripts/fetch-large.sh "$WHISPER/onnx/decoder_model_merged_q4f16.onnx" public/models/whisper-large-v3-turbo_timestamped/onnx/decoder_model_merged_q4f16.onnx 24

echo "\n[3/4] ONNX Runtime Web runtime assets"
mkdir -p public/ort/ort-1.31
V4="node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist"
[ -d "$V4" ] || { echo "Run npm install first"; exit 1; }
cp "$V4"/ort-wasm-simd-threaded* public/ort/ort-1.31/

echo "\n[4/4] Tesseract OCR runtime and Chinese data"
mkdir -p public/tesseract/core public/tesseract/lang
cp node_modules/tesseract.js/dist/worker.min.js public/tesseract/worker.min.js
cp node_modules/tesseract.js-core/tesseract-core-*.wasm.js node_modules/tesseract.js-core/tesseract-core-*.wasm public/tesseract/core/
curl -L --fail -sS -o public/tesseract/lang/chi_sim.traineddata.gz "https://cdn.jsdelivr.net/npm/@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz"
curl -L --fail -sS -o public/tesseract/lang/eng.traineddata.gz "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"

echo "\nModels are ready."
du -sh public/models public/ort public/tesseract
