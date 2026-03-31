use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::fs::File;
use std::collections::HashMap;
use std::io::copy;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tokio::time::{sleep, Duration};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TurboConfig {
    pub bit_depth: u32,
    pub kv_cache_compression: f32,
    pub enable_qjl: bool,
    pub target_device: String,
    pub rotation_mode: String,
    pub temperature: f32,
    pub top_p: f32,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LaunchRequest {
    pub model_id: String,
    pub model_name: String,
    pub model_path: String,
    pub config: TurboConfig,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LaunchResponse {
    pub session_id: String,
    pub model_id: String,
    pub model_name: String,
    pub model_path: String,
    pub pid: u32,
    pub status: String,
    pub runtime: String,
    pub base_url: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GenerateRequest {
    pub session_id: String,
    pub prompt: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GenerateResponse {
    pub session_id: String,
    pub content: String,
}

#[derive(Debug, Serialize)]
struct ChatMessage<'a> {
    role: &'a str,
    content: &'a str,
}

#[derive(Debug, Serialize)]
struct ChatCompletionRequest<'a> {
    model: &'a str,
    messages: Vec<ChatMessage<'a>>,
    temperature: f32,
    top_p: f32,
    stream: bool,
    max_tokens: u32,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Debug, Deserialize)]
struct ChatChoice {
    message: ChatCompletionMessage,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionMessage {
    content: String,
}

enum SessionBackend {
    LlamaServer {
        _child: Child,
        base_url: String,
    },
}

struct LaunchSession {
    model_name: String,
    config: TurboConfig,
    backend: SessionBackend,
}

static SESSIONS: OnceLock<Mutex<HashMap<String, Arc<LaunchSession>>>> = OnceLock::new();

fn session_store() -> &'static Mutex<HashMap<String, Arc<LaunchSession>>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn make_session_id(model_id: &str) -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    format!("{}-{}", model_id, stamp)
}

fn cache_type_for_level(level: f32) -> &'static str {
    if level <= 1.0 {
        "f16"
    } else if level <= 1.5 {
        "q8_0"
    } else if level <= 2.5 {
        "q4_0"
    } else {
        "q2_k"
    }
}

fn gpu_layers_for_target(target_device: &str) -> u32 {
    if target_device.eq_ignore_ascii_case("cpu") {
        0
    } else {
        999
    }
}

fn context_size_for_config(config: &TurboConfig) -> u32 {
    if config.bit_depth <= 2 {
        2048
    } else if config.kv_cache_compression >= 2.5 {
        3072
    } else {
        4096
    }
}

#[derive(Debug, Deserialize)]
struct GitHubReleaseAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    assets: Vec<GitHubReleaseAsset>,
}

fn find_executable_by_name(root: &Path, executable_name: &str) -> Option<PathBuf> {
    if !root.exists() {
        return None;
    }

    let direct = root.join(executable_name);
    if direct.exists() {
        return Some(direct);
    }

    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_executable_by_name(&path, executable_name) {
                return Some(found);
            }
        } else if path
            .file_name()
            .and_then(|value| value.to_str())
            .map(|value| value.eq_ignore_ascii_case(executable_name))
            .unwrap_or(false)
        {
            return Some(path);
        }
    }

    None
}

async fn download_file(client: &reqwest::Client, url: &str, destination: &Path) -> Result<(), String> {
    let response = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Download failed: {}", response.status()));
    }

    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let mut output = tokio::fs::File::create(destination).await.map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        tokio::io::AsyncWriteExt::write_all(&mut output, &chunk)
            .await
            .map_err(|e| e.to_string())?;
    }

    tokio::io::AsyncWriteExt::flush(&mut output)
        .await
        .map_err(|e| e.to_string())
}

fn extract_zip(zip_path: &Path, extract_dir: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;

    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let Some(enclosed) = entry.enclosed_name().map(|path| path.to_path_buf()) else {
            continue;
        };
        let outpath = extract_dir.join(enclosed);

        if entry.is_dir() {
            fs::create_dir_all(&outpath).map_err(|e| e.to_string())?;
            continue;
        }

        if let Some(parent) = outpath.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        let mut outfile = File::create(&outpath).map_err(|e| e.to_string())?;
        copy(&mut entry, &mut outfile).map_err(|e| e.to_string())?;
    }

    Ok(())
}

async fn ensure_llama_server_binary(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app_handle.path().app_config_dir().map_err(|e| e.to_string())?;
    let saved_path_file = config_dir.join("llama_server_path.txt");
    if saved_path_file.exists() {
        let value = fs::read_to_string(&saved_path_file).map_err(|e| e.to_string())?;
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                return Ok(candidate);
            }
            if candidate.is_dir() {
                let bundled = candidate.join("llama-server.exe");
                if bundled.exists() {
                    return Ok(bundled);
                }
            }
        }
    }

    if let Ok(path) = std::env::var("TURBOLM_LLAMA_SERVER") {
        let candidate = PathBuf::from(path);
        if candidate.exists() {
            return Ok(candidate);
        }
    }

    if let Ok(path) = which::which("llama-server") {
        return Ok(path);
    }
    if let Ok(path) = which::which("llama-server.exe") {
        return Ok(path);
    }

    let runtime_root = config_dir.join("llama-runtime");
    fs::create_dir_all(&runtime_root).map_err(|e| e.to_string())?;

    let binary_name = "llama-server.exe";
    if let Some(found) = find_executable_by_name(&runtime_root, binary_name) {
        return Ok(found);
    }

    let client = reqwest::Client::builder()
        .user_agent("TurboLM/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let release = client
        .get("https://api.github.com/repos/ggml-org/llama.cpp/releases/latest")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json::<GitHubRelease>()
        .await
        .map_err(|e| e.to_string())?;

    let asset = release
        .assets
        .iter()
        .find(|asset| {
            let name = asset.name.to_ascii_lowercase();
            name.contains("win") && name.contains("x64") && name.contains("cpu") && name.ends_with(".zip")
        })
        .or_else(|| {
            release.assets.iter().find(|asset| {
                let name = asset.name.to_ascii_lowercase();
                name.contains("win") && name.contains("x64") && name.ends_with(".zip")
            })
        })
        .ok_or_else(|| "No Windows x64 llama.cpp release asset was found.".to_string())?;

    let zip_path = runtime_root.join(&asset.name);
    download_file(&client, &asset.browser_download_url, &zip_path).await?;
    extract_zip(&zip_path, &runtime_root)?;

    find_executable_by_name(&runtime_root, binary_name)
        .ok_or_else(|| "Downloaded llama.cpp archive did not contain llama-server.exe.".to_string())
}

async fn spawn_llama_server(binary: &Path, request: &LaunchRequest) -> Result<(Child, String), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    drop(listener);

    let mut child = Command::new(binary)
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        .arg("-m")
        .arg(&request.model_path)
        .arg("--ctx-size")
        .arg(context_size_for_config(&request.config).to_string())
        .arg("--cache-type-k")
        .arg(cache_type_for_level(request.config.kv_cache_compression))
        .arg("--cache-type-v")
        .arg(cache_type_for_level(request.config.kv_cache_compression))
        .arg("--n-gpu-layers")
        .arg(gpu_layers_for_target(&request.config.target_device).to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;

    let base_url = format!("http://127.0.0.1:{port}");
    let client = reqwest::Client::builder()
        .user_agent("TurboLM/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let mut ready = false;
    for _ in 0..40 {
        match client.get(format!("{base_url}/v1/models")).send().await {
            Ok(response) if response.status().is_success() => {
                ready = true;
                break;
            }
            Ok(_) | Err(_) => sleep(Duration::from_millis(250)).await,
        }
    }

    if !ready {
        let _ = child.kill();
        return Err("llama-server started but did not become ready in time.".to_string());
    }

    Ok((child, base_url))
}

#[tauri::command]
pub async fn launch_model(app_handle: AppHandle, request: LaunchRequest) -> Result<LaunchResponse, String> {
    if !Path::new(&request.model_path).exists() {
        return Err(format!("Model file not found: {}", request.model_path));
    }

    let session_id = make_session_id(&request.model_id);

    let binary = ensure_llama_server_binary(&app_handle).await?;
    let (child, base_url) = spawn_llama_server(&binary, &request).await?;
    let pid = child.id();
    let session = Arc::new(LaunchSession {
        model_name: request.model_name.clone(),
        config: request.config.clone(),
        backend: SessionBackend::LlamaServer { _child: child, base_url: base_url.clone() },
    });

    session_store()
        .lock()
        .map_err(|e| e.to_string())?
        .insert(session_id.clone(), session);

    Ok(LaunchResponse {
        session_id,
        model_id: request.model_id,
        model_name: request.model_name,
        model_path: request.model_path,
        pid,
        status: "running".to_string(),
        runtime: "llama-server".to_string(),
        base_url: Some(base_url),
    })
}

async fn generate_with_llama_server(
    session: &LaunchSession,
    prompt: &str,
) -> Result<String, String> {
    let base_url = match &session.backend {
        SessionBackend::LlamaServer { base_url, .. } => base_url.clone(),
    };

    let client = reqwest::Client::builder()
        .user_agent("TurboLM/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let system_prompt = format!(
        "You are TurboLM running a local model. Answer the user directly and stay on topic. Do not invent product descriptions, identity statements, policy disclaimers, or filler preambles. If the answer is uncertain, say so briefly. Use concise markdown only when it helps readability. TurboQuant settings: bit depth {}-bit, KV-cache compression {}x, target device {}, rotation mode {}, temperature {}, top-p {}.",
        session.config.bit_depth,
        session.config.kv_cache_compression,
        session.config.target_device,
        session.config.rotation_mode,
        session.config.temperature,
        session.config.top_p
    );

    let request = ChatCompletionRequest {
        model: &session.model_name,
        messages: vec![
            ChatMessage {
                role: "system",
                content: &system_prompt,
            },
            ChatMessage {
                role: "user",
                content: prompt,
            },
        ],
        temperature: session.config.temperature,
        top_p: session.config.top_p,
        stream: false,
        max_tokens: 512,
    };

    let response = client
        .post(format!("{base_url}/v1/chat/completions"))
        .json(&request)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !response.status().is_success() {
        return Err(format!("llama-server returned {}", response.status()));
    }

    let payload = response
        .json::<ChatCompletionResponse>()
        .await
        .map_err(|e| e.to_string())?;

    payload
        .choices
        .into_iter()
        .next()
        .map(|choice| choice.message.content)
        .ok_or_else(|| "llama-server returned an empty completion.".to_string())
}

#[tauri::command]
pub async fn generate_response(request: GenerateRequest) -> Result<GenerateResponse, String> {
    let session = {
        let guard = session_store().lock().map_err(|e| e.to_string())?;
        guard
            .get(&request.session_id)
            .cloned()
            .ok_or_else(|| format!("Unknown session: {}", request.session_id))?
    };

    let content = generate_with_llama_server(&session, &request.prompt).await?;

    Ok(GenerateResponse {
        session_id: request.session_id,
        content,
    })
}
