use serde::{Deserialize, Serialize};
use std::env;
use std::io::{self, BufRead, Write};
use std::thread;
use std::time::Duration;

use crate::inference::TurboConfig;

#[derive(Debug, Clone)]
pub struct EngineMetadata {
    pub model_id: String,
    pub model_name: String,
    pub model_path: String,
    pub config: TurboConfig,
}

#[derive(Debug, Deserialize)]
struct EnginePrompt {
    prompt: String,
}

#[derive(Debug, Serialize)]
struct EngineReady {
    status: &'static str,
    model_id: String,
    model_name: String,
    model_path: String,
}

#[derive(Debug, Serialize)]
struct EngineReply {
    content: String,
}

fn arg_value(args: &[String], flag: &str) -> Option<String> {
    args.windows(2).find_map(|window| {
        if window[0] == flag {
            Some(window[1].clone())
        } else {
            None
        }
    })
}

pub fn metadata_from_args() -> Result<EngineMetadata, String> {
    let args: Vec<String> = env::args().collect();

    let model_id = arg_value(&args, "--model-id").ok_or_else(|| "Missing --model-id".to_string())?;
    let model_name = arg_value(&args, "--model-name").ok_or_else(|| "Missing --model-name".to_string())?;
    let model_path = arg_value(&args, "--model-path").ok_or_else(|| "Missing --model-path".to_string())?;

    let bit_depth = arg_value(&args, "--bit-depth")
        .ok_or_else(|| "Missing --bit-depth".to_string())?
        .parse::<u32>()
        .map_err(|e| e.to_string())?;

    let kv_cache_compression = arg_value(&args, "--kv-cache-compression")
        .ok_or_else(|| "Missing --kv-cache-compression".to_string())?
        .parse::<f32>()
        .map_err(|e| e.to_string())?;

    let enable_qjl = arg_value(&args, "--enable-qjl")
        .unwrap_or_else(|| "true".to_string())
        .parse::<bool>()
        .map_err(|e| e.to_string())?;

    let target_device = arg_value(&args, "--target-device").unwrap_or_else(|| "GPU".to_string());
    let rotation_mode = arg_value(&args, "--rotation-mode").unwrap_or_else(|| "static".to_string());
    let temperature = arg_value(&args, "--temperature")
        .unwrap_or_else(|| "0.7".to_string())
        .parse::<f32>()
        .map_err(|e| e.to_string())?;
    let top_p = arg_value(&args, "--top-p")
        .unwrap_or_else(|| "0.9".to_string())
        .parse::<f32>()
        .map_err(|e| e.to_string())?;

    Ok(EngineMetadata {
        model_id,
        model_name,
        model_path,
        config: TurboConfig {
            bit_depth,
            kv_cache_compression,
            enable_qjl,
            target_device,
            rotation_mode,
            temperature,
            top_p,
        },
    })
}

pub fn build_response_content(metadata: &EngineMetadata, prompt: &str) -> String {
    let prompt_summary = prompt
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .chars()
        .take(160)
        .collect::<String>();

    format!(
        "### {} response\n\nTurboQuant session `{}`\n\n- Device: `{}`\n- Bit depth: `{}-bit`\n- KV-cache compression: `{}x`\n- QJL: `{}`\n- Rotation mode: `{}`\n- Temperature: `{}`\n- Top-p: `{}`\n\nPrompt received:\n> {}\n\nSimulated local inference completed successfully through the sidecar process.\n\n```text\nmodel_id={}\nmodel_path={}\n```\n",
        metadata.model_name,
        metadata.model_id,
        metadata.config.target_device,
        metadata.config.bit_depth,
        metadata.config.kv_cache_compression,
        metadata.config.enable_qjl,
        metadata.config.rotation_mode,
        metadata.config.temperature,
        metadata.config.top_p,
        prompt_summary,
        metadata.model_id,
        metadata.model_path
    )
}

pub fn run_engine() -> ! {
    let metadata = match metadata_from_args() {
        Ok(metadata) => metadata,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    };

    let stdin = io::stdin();
    let mut stdout = io::stdout();

    let ready = EngineReady {
        status: "ready",
        model_id: metadata.model_id.clone(),
        model_name: metadata.model_name.clone(),
        model_path: metadata.model_path.clone(),
    };
    let _ = writeln!(stdout, "{}", serde_json::to_string(&ready).unwrap());
    let _ = stdout.flush();

    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };

        if line.trim().is_empty() {
            continue;
        }

        let prompt = match serde_json::from_str::<EnginePrompt>(&line) {
            Ok(prompt) => prompt,
            Err(error) => {
                let fallback = EngineReply {
                    content: format!("**Engine parse error**: {error}"),
                };
                let _ = writeln!(stdout, "{}", serde_json::to_string(&fallback).unwrap());
                let _ = stdout.flush();
                continue;
            }
        };

        thread::sleep(Duration::from_millis(250));
        let reply = EngineReply {
            content: build_response_content(&metadata, &prompt.prompt),
        };

        let _ = writeln!(stdout, "{}", serde_json::to_string(&reply).unwrap());
        let _ = stdout.flush();
    }

    std::process::exit(0);
}
