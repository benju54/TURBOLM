use crate::hardware::SystemMonitor;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::fs as async_fs;
use tokio::io::AsyncWriteExt;

#[derive(Serialize)]
pub struct SystemSpecs {
    pub cpu_model: String,
    pub ram_total: u64,
    pub gpu_model: Option<String>,
    pub vram_total: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ModelDescriptor {
    pub id: String,
    pub name: String,
    pub repo_id: String,
    pub size_gb: f32,
    pub required_vram_gb: f32,
    pub gated: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct ModelDownloadProgress {
    pub model_id: String,
    pub model_name: String,
    pub progress: u8,
    pub status: String,
    pub local_path: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteModelDescriptor {
    pub id: String,
    pub name: String,
    pub repo_id: String,
    pub size_gb: f32,
    pub required_vram_gb: f32,
    pub gated: bool,
    pub description: String,
    pub local_path: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedModelInfo {
    pub id: String,
    pub name: String,
    pub repo_id: String,
    pub local_path: String,
    pub source_file: String,
    pub file_size_bytes: u64,
}

#[derive(Debug, Deserialize)]
struct HuggingFaceModelInfo {
    siblings: Vec<HuggingFaceSibling>,
    gated: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct HuggingFaceSibling {
    rfilename: String,
    size: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize)]
struct DownloadManifest {
    model_id: String,
    model_name: String,
    repo_id: String,
    source_file: String,
    local_path: String,
    file_size_bytes: u64,
    gated: bool,
    downloaded_at_unix_ms: u128,
}

#[derive(Debug, Deserialize)]
struct HuggingFaceSearchItem {
    #[serde(rename = "modelId")]
    model_id: String,
    gated: Option<bool>,
    siblings: Option<Vec<HuggingFaceSibling>>,
    #[serde(rename = "tags")]
    _tags: Option<Vec<String>>,
}

#[tauri::command]
pub async fn get_system_specs() -> Result<SystemSpecs, String> {
    let monitor = SystemMonitor::new();
    let (cpu_model, ram_total, gpu_model, vram_total) = monitor.get_specs();
    Ok(SystemSpecs {
        cpu_model,
        ram_total,
        gpu_model,
        vram_total,
    })
}

#[tauri::command]
pub async fn save_hf_token(app_handle: AppHandle, token: String) -> Result<(), String> {
    let config_dir = app_handle.path().app_config_dir().map_err(|e| e.to_string())?;
    if !config_dir.exists() {
        fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    }
    let token_path = config_dir.join("hf_token.txt");
    fs::write(token_path, token).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_hf_token(app_handle: AppHandle) -> Result<Option<String>, String> {
    let config_dir = app_handle.path().app_config_dir().map_err(|e| e.to_string())?;
    let token_path = config_dir.join("hf_token.txt");

    if !token_path.exists() {
        return Ok(None);
    }

    let token = fs::read_to_string(token_path).map_err(|e| e.to_string())?;
    let trimmed = token.trim().to_string();
    if trimmed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(trimmed))
    }
}

#[tauri::command]
pub async fn save_llama_server_path(app_handle: AppHandle, path: String) -> Result<(), String> {
    let config_dir = app_handle.path().app_config_dir().map_err(|e| e.to_string())?;
    if !config_dir.exists() {
        fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    }

    let path_file = config_dir.join("llama_server_path.txt");
    fs::write(path_file, path.trim()).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_llama_server_path(app_handle: AppHandle) -> Result<Option<String>, String> {
    let config_dir = app_handle.path().app_config_dir().map_err(|e| e.to_string())?;
    let path_file = config_dir.join("llama_server_path.txt");

    if !path_file.exists() {
        return Ok(None);
    }

    let value = fs::read_to_string(path_file).map_err(|e| e.to_string())?;
    let trimmed = value.trim().to_string();
    if trimmed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(trimmed))
    }
}

fn models_root(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app_handle.path().app_config_dir().map_err(|e| e.to_string())?;
    let models_dir = config_dir.join("models");
    if !models_dir.exists() {
        fs::create_dir_all(&models_dir).map_err(|e| e.to_string())?;
    }
    Ok(models_dir)
}

fn estimate_model_size_and_vram(model_name: &str, model_id: &str) -> (f32, f32) {
    let text = format!("{} {}", model_name, model_id).to_ascii_lowercase();
    let params = if text.contains("1.5b") {
        1.5
    } else if text.contains("2b") {
        2.0
    } else if text.contains("3b") {
        3.0
    } else if text.contains("7b") {
        7.0
    } else if text.contains("8b") {
        8.0
    } else if text.contains("13b") {
        13.0
    } else if text.contains("14b") {
        14.0
    } else if text.contains("32b") {
        32.0
    } else if text.contains("70b") {
        70.0
    } else {
        7.0
    };

    let size_gb = (params * 0.55_f32).max(1.0_f32);
    let required_vram_gb = if params <= 2.0 {
        2.0
    } else if params <= 3.0 {
        4.0
    } else if params <= 7.0 {
        8.0
    } else if params <= 8.0 {
        10.0
    } else if params <= 14.0 {
        16.0
    } else {
        24.0
    };

    (size_gb, required_vram_gb)
}

fn score_gguf_file(name: &str) -> (u32, u32, bool) {
    let lower = name.to_ascii_lowercase();
    let bit_score = if lower.contains("q2") {
        2
    } else if lower.contains("q3") {
        3
    } else if lower.contains("q4") {
        4
    } else if lower.contains("q5") {
        5
    } else if lower.contains("q6") {
        6
    } else if lower.contains("q8") {
        8
    } else {
        16
    };

    let family_bonus = if lower.contains("k_m") {
        0
    } else if lower.contains("k_s") {
        1
    } else if lower.contains("q_") {
        2
    } else {
        3
    };

    let excluded = lower.contains("mmproj") || lower.contains("tokenizer");
    (bit_score, family_bonus, excluded)
}

fn choose_gguf_file(files: &[HuggingFaceSibling]) -> Result<(String, u64), String> {
    let mut candidates: Vec<(String, u64, (u32, u32, bool))> = files
        .iter()
        .filter_map(|file| {
            if !file.rfilename.to_ascii_lowercase().ends_with(".gguf") {
                return None;
            }

            let score = score_gguf_file(&file.rfilename);
            if score.2 {
                return None;
            }

            Some((file.rfilename.clone(), file.size.unwrap_or(0), score))
        })
        .collect();

    if candidates.is_empty() {
        return Err("No GGUF model files were found in the Hugging Face repository.".to_string());
    }

    candidates.sort_by(|a, b| {
        a.2.cmp(&b.2)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.0.cmp(&b.0))
    });

    let (file, size, _) = candidates.remove(0);
    Ok((file, size))
}

fn build_remote_model_descriptor(
    model_id: &str,
    gated: bool,
    source_file: &str,
    size_bytes: u64,
    local_path: Option<String>,
) -> RemoteModelDescriptor {
    let name = model_id
        .rsplit('/')
        .next()
        .unwrap_or(model_id)
        .replace('-', " ")
        .replace('_', " ");
    let (size_gb, required_vram_gb) = estimate_model_size_and_vram(&name, model_id);
    let description = format!(
        "GGUF model discovered on Hugging Face. Source file: {}.",
        source_file
    );

    RemoteModelDescriptor {
        id: model_id.to_string(),
        name,
        repo_id: model_id.to_string(),
        size_gb: if size_bytes > 0 {
            (size_bytes as f32 / (1024.0 * 1024.0 * 1024.0)).max(0.1)
        } else {
            size_gb
        },
        required_vram_gb,
        gated,
        description,
        local_path,
    }
}

async fn fetch_model_info(
    client: &reqwest::Client,
    repo_id: &str,
    token: Option<&str>,
) -> Result<HuggingFaceModelInfo, String> {
    let url = format!("https://huggingface.co/api/models/{}", repo_id);
    let mut request = client.get(url);

    if let Some(value) = token.filter(|value| !value.trim().is_empty()) {
        request = request.bearer_auth(value.trim());
    }

    let response = request.send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "Failed to inspect Hugging Face repository {}: {}",
            repo_id,
            response.status()
        ));
    }

    response.json::<HuggingFaceModelInfo>().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_huggingface_models(
    query: String,
    token: Option<String>,
) -> Result<Vec<RemoteModelDescriptor>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let client = reqwest::Client::builder()
        .user_agent("TurboLM/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let mut request = client
        .get("https://huggingface.co/api/models")
        .query(&[
            ("search", trimmed),
            ("limit", "20"),
            ("full", "true"),
            ("sort", "downloads"),
        ]);

    if let Some(value) = token.filter(|value| !value.trim().is_empty()) {
        request = request.bearer_auth(value.trim());
    }

    let response = request.send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Hugging Face search failed: {}", response.status()));
    }

    let items = response
        .json::<Vec<HuggingFaceSearchItem>>()
        .await
        .map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for item in items {
        let Some(siblings) = item.siblings.as_ref() else {
            continue;
        };

        if !siblings.iter().any(|s| s.rfilename.to_ascii_lowercase().ends_with(".gguf")) {
            continue;
        }

        if let Ok((source_file, size_bytes)) = choose_gguf_file(siblings) {
            results.push(build_remote_model_descriptor(
                &item.model_id,
                item.gated.unwrap_or(false),
                &source_file,
                size_bytes,
                None,
            ));
        }
    }

    Ok(results)
}

#[tauri::command]
pub async fn list_downloaded_models(app_handle: AppHandle) -> Result<Vec<DownloadedModelInfo>, String> {
    let models_dir = models_root(&app_handle)?;
    let mut downloaded = Vec::new();

    let entries = fs::read_dir(models_dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let manifest_path = path.join("model.gguf.manifest.json");
        let manifest_path_alt = fs::read_dir(&path)
            .ok()
            .and_then(|iter| {
                iter.flatten()
                    .map(|entry| entry.path())
                    .find(|candidate| candidate.extension().and_then(|ext| ext.to_str()) == Some("json"))
            });

        let manifest_source = manifest_path
            .exists()
            .then_some(manifest_path)
            .or(manifest_path_alt);

        let Some(manifest_file) = manifest_source else {
            continue;
        };

        let content = fs::read_to_string(&manifest_file).map_err(|e| e.to_string())?;
        let manifest = serde_json::from_str::<DownloadManifest>(&content).map_err(|e| e.to_string())?;

        downloaded.push(DownloadedModelInfo {
            id: manifest.model_id,
            name: manifest.model_name,
            repo_id: manifest.repo_id,
            local_path: manifest.local_path,
            source_file: manifest.source_file,
            file_size_bytes: manifest.file_size_bytes,
        });
    }

    Ok(downloaded)
}

#[tauri::command]
pub async fn delete_downloaded_model(app_handle: AppHandle, model_id: String) -> Result<(), String> {
    let models_dir = models_root(&app_handle)?;
    let model_dir = models_dir.join(&model_id);
    if model_dir.exists() {
        fs::remove_dir_all(&model_dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

async fn download_stream_to_file(
    app_handle: &AppHandle,
    model: &ModelDescriptor,
    download_url: &str,
    token: Option<&str>,
    destination: &Path,
    total_bytes: u64,
) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        if !parent.exists() {
            async_fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
        }
    }

    let temp_path = destination.with_extension("part");
    if temp_path.exists() {
        let _ = async_fs::remove_file(&temp_path).await;
    }

    let client = reqwest::Client::builder()
        .user_agent("TurboLM/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let mut request = client.get(download_url);
    if let Some(value) = token.filter(|value| !value.trim().is_empty()) {
        request = request.bearer_auth(value.trim());
    }

    let response = request.send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "Download failed for {}: {}",
            download_url,
            response.status()
        ));
    }

    let expected_total = response
        .content_length()
        .filter(|value| *value > 0)
        .unwrap_or(total_bytes);

    let mut output = async_fs::File::create(&temp_path).await.map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emitted_progress: u8 = 0;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        output.write_all(&chunk).await.map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;

        let progress = if expected_total > 0 {
            ((downloaded as f64 / expected_total as f64) * 100.0)
                .round()
                .clamp(0.0, 99.0) as u8
        } else {
            last_emitted_progress.saturating_add(1).min(99)
        };

        if progress > last_emitted_progress {
            last_emitted_progress = progress;
            let payload = ModelDownloadProgress {
                model_id: model.id.clone(),
                model_name: model.name.clone(),
                progress,
                status: "downloading".to_string(),
                local_path: Some(destination.to_string_lossy().to_string()),
            };
            let _ = app_handle.emit("model-download-progress", payload);
        }
    }

    output.flush().await.map_err(|e| e.to_string())?;
    async_fs::rename(&temp_path, destination).await.map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn download_model(
    app_handle: AppHandle,
    model: ModelDescriptor,
    token: Option<String>,
) -> Result<String, String> {
    let models_dir = models_root(&app_handle)?;
    let client = reqwest::Client::builder()
        .user_agent("TurboLM/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let info = fetch_model_info(&client, &model.repo_id, token.as_deref()).await?;
    if model.gated && info.gated.unwrap_or(false) && token.as_deref().unwrap_or("").trim().is_empty() {
        return Err("This model repository is gated. Provide a Hugging Face token first.".to_string());
    }

    let (source_file, source_size) = choose_gguf_file(&info.siblings)?;
    let model_dir = models_dir.join(&model.id);
    if !model_dir.exists() {
        async_fs::create_dir_all(&model_dir).await.map_err(|e| e.to_string())?;
    }

    let file_name = source_file.rsplit('/').next().unwrap_or("model.gguf");
    let destination = model_dir.join(file_name);
    let encoded_file = source_file
        .split('/')
        .map(urlencoding::encode)
        .collect::<Vec<_>>()
        .join("/");
    let download_url = format!("https://huggingface.co/{}/resolve/main/{}", model.repo_id, encoded_file);

    let start_payload = ModelDownloadProgress {
        model_id: model.id.clone(),
        model_name: model.name.clone(),
        progress: 0,
        status: "fetching".to_string(),
        local_path: Some(destination.to_string_lossy().to_string()),
    };
    let _ = app_handle.emit("model-download-progress", start_payload);

    download_stream_to_file(
        &app_handle,
        &model,
        &download_url,
        token.as_deref(),
        &destination,
        source_size,
    )
    .await?;

    let manifest = DownloadManifest {
        model_id: model.id.clone(),
        model_name: model.name.clone(),
        repo_id: model.repo_id.clone(),
        source_file: source_file.clone(),
        local_path: destination.to_string_lossy().to_string(),
        file_size_bytes: source_size,
        gated: model.gated || info.gated.unwrap_or(false),
        downloaded_at_unix_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default(),
    };

    let manifest_path = destination.with_file_name("model.gguf.manifest.json");
    let manifest_json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
    async_fs::write(&manifest_path, manifest_json)
        .await
        .map_err(|e| e.to_string())?;

    let complete_payload = ModelDownloadProgress {
        model_id: model.id,
        model_name: model.name,
        progress: 100,
        status: "complete".to_string(),
        local_path: Some(destination.to_string_lossy().to_string()),
    };
    let _ = app_handle.emit("model-download-complete", complete_payload);

    Ok(destination.to_string_lossy().to_string())
}
