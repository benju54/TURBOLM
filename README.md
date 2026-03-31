# TurboLM

TurboLM is a desktop app for running open-source GGUF models locally with TurboQuant controls. It is packaged as a Windows EXE with Tauri and uses a Next.js frontend with a Rust backend.

![TurboLM screenshot](assets/TurboLM.png)

## Features

- Local GGUF model search, download, launch, and delete
- Hugging Face token support for gated models
- Real CPU, RAM, and GPU telemetry
- TurboQuant runtime controls for bit depth, KV-cache compression, temperature, top-p, and QJL
- Automatic `llama-server` runtime resolution
- Windows EXE builds through Tauri

## Tech Stack

- Next.js 16
- React 19
- Tauri 2
- Rust
- llama.cpp `llama-server`

## Run Locally

```bash
npm install
npm run tauri dev
```

## Build

```bash
npm run tauri build
```

## Notes

- The first launch can download the local `llama-server` runtime if one is not already installed.
- Some models require a Hugging Face token.
