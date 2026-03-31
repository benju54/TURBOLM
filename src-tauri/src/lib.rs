mod hardware;
mod commands;
mod engine;
mod inference;

pub use engine::run_engine;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .invoke_handler(tauri::generate_handler![
      commands::get_system_specs,
      commands::save_hf_token,
      commands::get_hf_token,
      commands::save_llama_server_path,
      commands::get_llama_server_path,
      commands::search_huggingface_models,
      commands::list_downloaded_models,
      commands::delete_downloaded_model,
      commands::download_model,
      inference::launch_model,
      inference::generate_response
    ])
    .setup(|app| {
      let app_handle = app.handle().clone();
      
      // Start telemetry loop
      tauri::async_runtime::spawn(async move {
          hardware::start_telemetry(app_handle).await;
      });

      if cfg!(debug_assertions) {
        let _ = app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        );
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
