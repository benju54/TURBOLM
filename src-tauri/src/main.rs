// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  let mut args = std::env::args();
  if args.any(|arg| arg == "--turbolm-engine") {
    turbolm_lib::run_engine();
  }

  turbolm_lib::run();
}
