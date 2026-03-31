'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useModelStore } from '@/store/useModelStore';
import { Zap, Sliders, Info, Gauge, Cpu, ShieldCheck, Server, Save, CircleAlert } from 'lucide-react';

export const Sidebar = () => {
  const { turboConfig, setTurboConfig, systemSpecs, autoOptimize, modelStatus, llamaServerPath, setLlamaServerPath, selectedModel } = useModelStore();
  const [runtimePath, setRuntimePath] = useState(llamaServerPath ?? '');
  const [savingRuntimePath, setSavingRuntimePath] = useState(false);

  const vramGb = systemSpecs?.vram_total ? systemSpecs.vram_total / (1024 ** 3) : 0;
  const memoryHint =
    vramGb >= 24 ? 'Large GPU window'
    : vramGb >= 12 ? 'Balanced TurboQuant'
    : 'CPU-first fallback';
  const estimatedMemorySaved = Math.max(
    0,
    Math.min(
      92,
      Math.round(((turboConfig.kvCacheCompression - 1) / Math.max(turboConfig.kvCacheCompression, 1)) * 100),
    ),
  );
  const activeRuntime = llamaServerPath ? 'Custom runtime path saved' : 'Auto-download enabled';

  useEffect(() => {
    setRuntimePath(llamaServerPath ?? '');
  }, [llamaServerPath]);

  const saveRuntimePath = async () => {
    setSavingRuntimePath(true);
    try {
      await invoke('save_llama_server_path', { path: runtimePath });
      setLlamaServerPath(runtimePath.trim() ? runtimePath.trim() : null);
    } finally {
      setSavingRuntimePath(false);
    }
  };

  return (
    <div className="flex flex-col gap-8 h-full">
      <section>
        <div className="flex items-center gap-2 mb-4 text-xs font-bold text-gray-400 uppercase tracking-widest">
          <Server className="w-3 h-3 text-[#bc13fe]" />
          Runtime Override
        </div>

        <div className="space-y-3 bg-[rgba(188,19,254,0.05)] p-4 rounded-xl border border-[rgba(188,19,254,0.15)]">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-widest">
            <span className="text-gray-500">llama-server</span>
            <span className={`font-bold ${llamaServerPath ? 'text-emerald-400' : 'text-amber-400'}`}>
              {llamaServerPath ? 'Custom path' : 'Auto-download'}
            </span>
          </div>
          <input
            type="text"
            value={runtimePath}
            onChange={(e) => setRuntimePath(e.target.value)}
            placeholder="C:\\Tools\\llama-server.exe"
            className="w-full bg-black border border-gray-800 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[#bc13fe] transition-colors"
          />
          <button
            onClick={() => void saveRuntimePath()}
            disabled={savingRuntimePath}
            className="w-full inline-flex items-center justify-center gap-2 py-2 bg-[#bc13fe] text-black text-xs font-black rounded-lg hover:opacity-90 transition-all disabled:opacity-60"
          >
            <Save className="w-3 h-3" />
            {savingRuntimePath ? 'Saving...' : 'Save Runtime Path'}
          </button>
          <div className="flex items-start gap-2 text-[10px] text-gray-500 leading-tight">
            <CircleAlert className="w-3 h-3 mt-0.5 text-amber-400" />
            <span>
              If the path is empty, TurboLM will look in `PATH`, then auto-download the official llama.cpp Windows CPU runtime.
            </span>
          </div>
        </div>
      </section>

      <section>
        <div className="flex items-center gap-2 mb-4 text-xs font-bold text-gray-400 uppercase tracking-widest">
          <Zap className="w-3 h-3 text-[#00f2ff]" />
          TurboQuant Runtime
        </div>

        <div className="space-y-5 bg-[rgba(30,30,30,0.3)] p-4 rounded-xl border border-[#252525]">
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-gray-400">Bit Precision</span>
              <span className="text-[#00f2ff] font-mono">{turboConfig.bitDepth}-bit</span>
            </div>
            <input
              type="range"
              min="2"
              max="8"
              step="2"
              value={turboConfig.bitDepth}
              onChange={(e) => setTurboConfig({ bitDepth: parseInt(e.target.value, 10) })}
              className="w-full accent-[#00f2ff] h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-gray-500 font-mono">
              <span>INT2</span>
              <span>INT4</span>
              <span>INT8</span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-gray-400">KV-Cache Compression</span>
              <span className="text-[#bc13fe] font-mono">{turboConfig.kvCacheCompression.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min="0.5"
              max="4.0"
              step="0.5"
              value={turboConfig.kvCacheCompression}
              onChange={(e) => setTurboConfig({ kvCacheCompression: parseFloat(e.target.value) })}
              className="w-full accent-[#bc13fe] h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-gray-400">Temperature</span>
              <span className="text-white font-mono">{turboConfig.temperature.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min="0.1"
              max="1.5"
              step="0.1"
              value={turboConfig.temperature}
              onChange={(e) => setTurboConfig({ temperature: parseFloat(e.target.value) })}
              className="w-full accent-[#10b981] h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-gray-400">Top-P</span>
              <span className="text-white font-mono">{turboConfig.topP.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min="0.1"
              max="1.0"
              step="0.1"
              value={turboConfig.topP}
              onChange={(e) => setTurboConfig({ topP: parseFloat(e.target.value) })}
              className="w-full accent-[#00f2ff] h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
            />
          </div>

          <label className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[rgba(0,242,255,0.05)] border border-[rgba(0,242,255,0.08)]">
            <span className="flex items-center gap-2 text-xs text-gray-300">
              <ShieldCheck className="w-3 h-3 text-[#00f2ff]" />
              Enable QJL
            </span>
            <input
              type="checkbox"
              checked={turboConfig.enableQjl}
              onChange={(e) => setTurboConfig({ enableQjl: e.target.checked })}
              className="accent-[#00f2ff]"
            />
          </label>

          <div className="flex items-center gap-2 px-2 py-1 rounded bg-[rgba(0,242,255,0.05)] border border-[rgba(0,242,255,0.1)]">
            <Info className="w-3 h-3 text-[#00f2ff]" />
            <span className="text-[10px] text-gray-400">Rotation Mode: {turboConfig.rotationMode}</span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px] text-gray-500 uppercase tracking-widest">
            <span className="inline-flex items-center gap-1">
              <Cpu className="w-3 h-3" />
              {systemSpecs?.cpu_model || 'Detecting CPU'}
            </span>
            <span>{memoryHint}</span>
          </div>

          <button
            onClick={autoOptimize}
            className="w-full py-2 bg-[#00f2ff] text-black text-xs font-black rounded-lg hover:opacity-90 transition-all uppercase tracking-tighter"
          >
            Auto-Optimize for VRAM
          </button>

          <div className="flex items-center justify-between text-[10px] text-gray-500">
            <span className="inline-flex items-center gap-1">
              <Gauge className="w-3 h-3" />
              Mode
            </span>
            <span className="text-[#bc13fe] font-bold uppercase">{modelStatus}</span>
          </div>
        </div>
      </section>

      <section>
        <div className="flex items-center gap-2 mb-4 text-xs font-bold text-gray-400 uppercase tracking-widest">
          <Sliders className="w-3 h-3 text-gray-400" />
          Model Settings
        </div>
        <div className="space-y-4 px-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-400">Temperature</span>
            <span className="text-white font-mono">{turboConfig.temperature.toFixed(1)}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-400">Top-P</span>
            <span className="text-white font-mono">{turboConfig.topP.toFixed(1)}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-400">Max Tokens</span>
            <span className="text-white font-mono">4096</span>
          </div>
        </div>
      </section>

      <section className="mt-auto">
        <div className="p-4 bg-[rgba(188,19,254,0.05)] border border-[rgba(188,19,254,0.2)] rounded-xl">
          <div className="text-[10px] font-bold text-[#bc13fe] uppercase tracking-widest mb-1">TurboQuant Estimate</div>
          <div className="text-2xl font-black text-white">{estimatedMemorySaved}% <span className="text-xs text-[#bc13fe] font-normal uppercase ml-2">KV-cache saved</span></div>
          <div className="mt-2 text-[10px] text-gray-500 leading-tight">
            {selectedModel?.name ? `Selected model: ${selectedModel.name}.` : 'No model selected.'} {activeRuntime}
          </div>
        </div>
      </section>
    </div>
  );
};
