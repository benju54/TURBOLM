use serde::Serialize;
use sysinfo::System;
use nvml_wrapper::Nvml;
use tauri::{AppHandle, Emitter};
use std::time::Duration;
use std::process::Command;
use tokio::time;

#[derive(Serialize, Clone, Debug)]
pub struct HardwareStats {
    pub cpu_usage: f32,
    pub ram_usage: f32,
    pub ram_total: u64,
    pub gpu_usage: Option<f32>,
    pub vram_usage: Option<f32>,
    pub vram_total: Option<u64>,
    pub gpu_model: Option<String>,
}

pub struct SystemMonitor {
    sys: System,
    nvml: Option<Nvml>,
    gpu_model_hint: Option<String>,
}

impl SystemMonitor {
    pub fn new() -> Self {
        let mut sys = System::new_all();
        sys.refresh_all();
        let nvml = Nvml::init().ok();
        let gpu_model_hint = Self::detect_gpu_model();
        Self { sys, nvml, gpu_model_hint }
    }

    pub fn get_stats(&mut self) -> HardwareStats {
        self.sys.refresh_cpu();
        self.sys.refresh_memory();

        let cpu_usage = self.sys.global_cpu_info().cpu_usage();
        let ram_total = self.sys.total_memory();
        let ram_used = self.sys.used_memory();
        let ram_usage = if ram_total > 0 {
            (ram_used as f32 / ram_total as f32) * 100.0
        } else {
            0.0
        };

        let mut gpu_usage = None;
        let mut vram_usage = None;
        let mut vram_total = None;
        let mut gpu_model = self.gpu_model_hint.clone();

        if let Some(ref nvml) = self.nvml {
            if let Ok(device) = nvml.device_by_index(0) {
                if let Ok(util) = device.utilization_rates() {
                    gpu_usage = Some(util.gpu as f32);
                }
                if let Ok(mem) = device.memory_info() {
                    vram_total = Some(mem.total);
                    vram_usage = Some((mem.used as f32 / mem.total as f32) * 100.0);
                }
                if let Ok(name) = device.name() {
                    gpu_model = Some(name);
                }
            }
        }

        HardwareStats {
            cpu_usage,
            ram_usage,
            ram_total,
            gpu_usage,
            vram_usage,
            vram_total,
            gpu_model,
        }
    }

    pub fn get_specs(&self) -> (String, u64, Option<String>, Option<u64>) {
        let cpu_model = self.sys.global_cpu_info().brand().to_string();
        let ram_total = self.sys.total_memory();
        
        let mut gpu_model = self.gpu_model_hint.clone();
        let mut vram_total = None;

        if let Some(ref nvml) = self.nvml {
            if let Ok(device) = nvml.device_by_index(0) {
                gpu_model = device.name().ok();
                vram_total = device.memory_info().map(|m| m.total).ok();
            }
        }

        (cpu_model, ram_total, gpu_model, vram_total)
    }

    fn detect_gpu_model() -> Option<String> {
        let powershell = Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "(Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name)",
            ])
            .output()
            .ok()
            .and_then(|output| {
                if output.status.success() {
                    String::from_utf8(output.stdout).ok()
                } else {
                    None
                }
            })
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());

        if powershell.is_some() {
            return powershell;
        }

        Command::new("wmic")
            .args(["path", "win32_VideoController", "get", "name"])
            .output()
            .ok()
            .and_then(|output| {
                if output.status.success() {
                    String::from_utf8(output.stdout).ok()
                } else {
                    None
                }
            })
            .and_then(|value| {
                value
                    .lines()
                    .map(str::trim)
                    .find(|line| !line.is_empty() && !line.eq_ignore_ascii_case("Name"))
                    .map(|line| line.to_string())
            })
    }
}

pub async fn start_telemetry(app_handle: AppHandle) {
    let mut monitor = SystemMonitor::new();
    let mut interval = time::interval(Duration::from_secs(1));

    loop {
        interval.tick().await;
        let stats = monitor.get_stats();
        let _ = app_handle.emit("hardware-update", stats);
    }
}
