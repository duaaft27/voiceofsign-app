#!/usr/bin/env python3
"""Download the Whisper model files into ./models/<MODEL>/ so the app is self-contained.
Run ONCE on your laptop (with internet), from inside the pwa_dialogue folder:
    python download_model.py                 # whisper-tiny (default)
    python download_model.py Xenova/whisper-base
No extra packages needed (standard library only).
"""
import json, os, sys, urllib.request

MODEL = sys.argv[1] if len(sys.argv) > 1 else "Xenova/whisper-tiny"
DTYPE_SUFFIX = "_quantized"          # matches dtype 'q8' in app.js
API = f"https://huggingface.co/api/models/{MODEL}"
RAW = f"https://huggingface.co/{MODEL}/resolve/main/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", *MODEL.split("/"))

def want(path):
    base = os.path.basename(path)
    if path.startswith("onnx/"):
        return base in (f"encoder_model{DTYPE_SUFFIX}.onnx", f"decoder_model_merged{DTYPE_SUFFIX}.onnx")
    return "/" not in path and base in (
        "config.json", "generation_config.json", "preprocessor_config.json",
        "tokenizer.json", "tokenizer_config.json", "vocab.json", "merges.txt",
        "normalizer.json", "added_tokens.json", "special_tokens_map.json")

with urllib.request.urlopen(API) as r:
    files = [s["rfilename"] for s in json.load(r)["siblings"]]
todo = [f for f in files if want(f)]
if not any(f.startswith("onnx/") for f in todo):
    sys.exit("No matching ONNX files found in this repo — check the model name.")
for f in todo:
    dst = os.path.join(OUT, *f.split("/"))
    if os.path.exists(dst):
        print("skip", f); continue
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    print("downloading", f, "...")
    urllib.request.urlretrieve(RAW + f, dst)
print("Done ->", OUT)
