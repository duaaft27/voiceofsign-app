# pwa_dialogue — VoiceOfSign (Android / Desktop Chrome)

Files: index.html, styles.css, app.js, sw.js, manifest.json, icons/, vendor/ (Transformers.js + ONNX WASM, self-hosted), models/ (Whisper files), download_model.py

## 1) Get the model files (once, on a laptop with internet)
    cd pwa_dialogue
    python download_model.py                    # -> models/Xenova/whisper-tiny/  (~40-80 MB)
Expected result:
    models/Xenova/whisper-tiny/config.json, generation_config.json, preprocessor_config.json, tokenizer.json, tokenizer_config.json ...
    models/Xenova/whisper-tiny/onnx/encoder_model_quantized.onnx
    models/Xenova/whisper-tiny/onnx/decoder_model_merged_quantized.onnx

## 2) Test locally
    cd pwa_dialogue
    python -m http.server 8000                  # then open http://localhost:8000 in Chrome (localhost counts as secure)
Phone: use Chrome remote debugging (chrome://inspect, port forwarding 8000) or deploy (step 3).

## 3) Deploy (needs HTTPS + Service Worker support) — GitHub Pages recommended
Upload the WHOLE folder (keep the structure). Open https://<user>.github.io/<repo>/ .
tiiny.site: untested for service workers and for size limits; the folder is ~15 MB without models.

## 4) First-run on the phone (online, once)
Open the site -> tap "تجهيز الوضع الأوفلاين" and wait for "جاهز ✓" -> then airplane mode test.

## Notes
- Cloud STT (Web Speech) needs internet. Local Whisper works offline after step 4.
- Changing any file? Bump VERSION in sw.js, then reload twice.
- Android/Desktop Chrome only. iOS/Safari is out of scope (no Web Bluetooth).
