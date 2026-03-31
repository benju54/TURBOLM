'use client';

import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Download,
  Key,
  Lock,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useModelStore, type ModelDescriptor, type TurboConfig } from '@/store/useModelStore';

type LaunchResponse = {
  session_id: string;
  model_id: string;
  model_name: string;
  model_path: string;
  status: string;
};

type DownloadedModelInfo = {
  id: string;
  name: string;
  repoId: string;
  localPath: string;
  sourceFile: string;
  fileSizeBytes: number;
};

const MODEL_CATALOG: ModelDescriptor[] = [
  {
    id: 'qwen-2.5-1.5b-gguf',
    name: 'Qwen2.5 1.5B GGUF',
    repoId: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    sizeGb: 1.0,
    requiredVramGb: 2,
    gated: false,
    description: 'Small, fast, and ideal for extremely low-memory local runs.',
  },
  {
    id: 'llama-3-2-3b-gguf',
    name: 'Llama-3.2 3B GGUF',
    repoId: 'SandLogicTechnologies/Llama-3.2-3B-Instruct-GGUF',
    sizeGb: 2.0,
    requiredVramGb: 4,
    gated: false,
    description: 'Balanced general chat model for small laptops and compact GPUs.',
  },
  {
    id: 'mistral-7b-v03-gguf',
    name: 'Mistral 7B GGUF',
    repoId: 'SandLogicTechnologies/Mistral-7B-Instruct-v0.3-GGUF',
    sizeGb: 4.1,
    requiredVramGb: 8,
    gated: false,
    description: 'Higher-quality 7B option when a larger VRAM budget is available.',
  },
];

const serializeTurboConfig = (config: TurboConfig) => ({
  bit_depth: config.bitDepth,
  kv_cache_compression: config.kvCacheCompression,
  enable_qjl: config.enableQjl,
  target_device: config.targetDevice,
  rotation_mode: config.rotationMode,
  temperature: config.temperature,
  top_p: config.topP,
});

const compatibleTone = (label: 'Optimal' | 'Slow' | 'Insufficient VRAM') => {
  if (label === 'Optimal') return 'green';
  if (label === 'Slow') return 'yellow';
  return 'red';
};

export const ModelLibrary = () => {
  const {
    hfToken,
    setHfToken,
    isDownloading,
    downloadProgress,
    downloadPath,
    systemSpecs,
    selectedModel,
    setSelectedModel,
    setSessionId,
    setModelStatus,
    setLaunchError,
    turboConfig,
    modelStatus,
  } = useModelStore();

  const [showTokenInput, setShowTokenInput] = useState(!hfToken);
  const [tempToken, setTempToken] = useState(hfToken);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<ModelDescriptor[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [installedModels, setInstalledModels] = useState<DownloadedModelInfo[]>([]);

  useEffect(() => {
    setShowTokenInput(!hfToken);
    setTempToken(hfToken);
  }, [hfToken]);

  const refreshInstalledModels = async () => {
    try {
      const models = await invoke<DownloadedModelInfo[]>('list_downloaded_models');
      setInstalledModels(models);
    } catch {
      setInstalledModels([]);
    }
  };

  useEffect(() => {
    void refreshInstalledModels();
  }, []);

  useEffect(() => {
    const query = search.trim();
    if (query.length < 2) {
      setSearchResults(null);
      setSearchLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      const runSearch = async () => {
        setSearchLoading(true);
        try {
          const results = await invoke<ModelDescriptor[]>('search_huggingface_models', {
            query,
            token: hfToken || null,
          });
          setSearchResults(results);
        } catch {
          setSearchResults([]);
        } finally {
          setSearchLoading(false);
        }
      };

      void runSearch();
    }, 300);

    return () => window.clearTimeout(timer);
  }, [search, hfToken]);

  const saveToken = async () => {
    try {
      await invoke('save_hf_token', { token: tempToken });
      setHfToken(tempToken);
      setShowTokenInput(false);
      setLaunchError(null);
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'Failed to save Hugging Face token.');
    }
  };

  const installedPathFor = (modelId: string) =>
    installedModels.find((entry) => entry.id === modelId)?.localPath ?? null;

  const deleteModel = async (model: ModelDescriptor) => {
    try {
      await invoke('delete_downloaded_model', { modelId: model.id });
      await refreshInstalledModels();

      if (selectedModel?.id === model.id) {
        setSelectedModel(null);
        setSessionId(null);
        setModelStatus('idle');
      }

      setLaunchError(null);
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : 'Failed to delete the downloaded model.');
    }
  };

  const launchSelectedModel = async (model: ModelDescriptor, localPath: string) => {
    const response = await invoke<LaunchResponse>('launch_model', {
      request: {
        model_id: model.id,
        model_name: model.name,
        model_path: localPath,
        config: serializeTurboConfig(turboConfig),
      },
    });

    setSessionId(response.session_id);
    setModelStatus('running');
    setLaunchError(null);
  };

  const downloadAndLaunch = async (model: ModelDescriptor) => {
    if (model.gated && !hfToken) {
      setShowTokenInput(true);
      setLaunchError('This model is gated. Save a Hugging Face token first.');
      return;
    }

    try {
      setSelectedModel(model);
      const installedPath = installedPathFor(model.id);
      const localPath =
        installedPath ||
        (await invoke<string>('download_model', {
          model: {
            id: model.id,
            name: model.name,
            repo_id: model.repoId,
            size_gb: model.sizeGb,
            required_vram_gb: model.requiredVramGb,
            gated: model.gated,
          },
          token: hfToken || null,
        }));

      if (!installedPath) {
        setModelStatus('downloading');
      }

      setModelStatus('launching');
      setLaunchError(null);
      await launchSelectedModel(model, localPath);
      await refreshInstalledModels();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Model launch failed.';
      setLaunchError(message);
      setModelStatus('error');
    }
  };

  const compatibilityFor = (model: ModelDescriptor) => {
    const vramGb = systemSpecs?.vram_total ? systemSpecs.vram_total / (1024 ** 3) : 0;
    const ramGb = systemSpecs?.ram_total ? systemSpecs.ram_total / (1024 ** 3) : 0;

    if (vramGb > 0 && model.requiredVramGb > vramGb) {
      return { label: 'Insufficient VRAM' as const, tone: 'red' as const };
    }

    if (ramGb > 0 && model.sizeGb > ramGb) {
      return { label: 'Slow' as const, tone: 'yellow' as const };
    }

    return { label: 'Optimal' as const, tone: 'green' as const };
  };

  const filteredModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return MODEL_CATALOG;

    return MODEL_CATALOG.filter((model) =>
      [model.name, model.repoId, model.description].some((value) => value.toLowerCase().includes(query)),
    );
  }, [search]);

  const displayModels = useMemo(() => {
    const query = search.trim();
    if (query.length >= 2) {
      return searchResults ?? [];
    }
    return filteredModels;
  }, [filteredModels, search, searchResults]);

  return (
    <div className="flex flex-col gap-6 h-full">
      <section>
        <div className="flex items-center justify-between mb-4">
          <div className="text-xs font-bold text-gray-400 uppercase tracking-widest">Model Library</div>
          <button
            onClick={() => setShowTokenInput(!showTokenInput)}
            className={`p-1.5 rounded-md border transition-colors ${hfToken ? 'border-[#00f2ff] text-[#00f2ff]' : 'border-gray-700 text-gray-500 hover:border-gray-500'}`}
          >
            <Key className="w-3.5 h-3.5" />
          </button>
        </div>

        {showTokenInput && (
          <div className="mb-4 space-y-2 p-3 bg-[rgba(0,242,255,0.03)] border border-[rgba(255,255,255,0.08)] rounded-lg">
            <div className="text-[10px] text-[#00f2ff] uppercase font-bold mb-1">HF Token</div>
            <input
              type="password"
              placeholder="hf_..."
              value={tempToken}
              onChange={(e) => setTempToken(e.target.value)}
              className="w-full bg-black border border-gray-800 rounded px-2 py-1 text-xs focus:outline-none focus:border-[#00f2ff]"
            />
            <button
              onClick={saveToken}
              className="w-full py-1.5 bg-[#00f2ff] text-black text-[10px] font-bold rounded uppercase hover:opacity-90"
            >
              Save Token
            </button>
          </div>
        )}

        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Hugging Face GGUF repos..."
            className="w-full bg-[rgba(20,20,20,0.95)] border border-[#252525] rounded-xl pl-9 pr-10 py-2 text-xs focus:outline-none focus:border-[#00f2ff] transition-colors"
          />
          {searchLoading && (
            <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-500 animate-spin" />
          )}
        </div>

        <div className="space-y-3">
          {displayModels.map((model) => {
            const compatibility = compatibilityFor(model);
            const installedPath = installedPathFor(model.id);
            const isLocked = model.gated && !hfToken;
            const isSelected = selectedModel?.id === model.id;
            const statusTone = compatibleTone(compatibility.label);

            return (
              <div
                key={model.id}
                onClick={() => setSelectedModel(model)}
                className={`group p-3 bg-[rgba(24,24,24,0.95)] border rounded-xl hover:border-gray-600 transition-colors cursor-pointer ${
                  isSelected ? 'border-[#00f2ff]' : 'border-[#252525]'
                }`}
              >
                <div className="flex justify-between items-start mb-2 gap-3">
                  <div>
                    <div className="text-sm font-bold text-white group-hover:text-[#00f2ff] transition-colors">
                      {model.name}
                    </div>
                    <div className="text-[10px] text-gray-500 mt-1">{model.description}</div>
                  </div>
                  <div
                    className={`flex items-center gap-1 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-sm ${
                      statusTone === 'green'
                        ? 'bg-green-500/10 text-green-400'
                        : statusTone === 'yellow'
                          ? 'bg-yellow-500/10 text-yellow-400'
                          : 'bg-red-500/10 text-red-400'
                    }`}
                  >
                    {compatibility.label === 'Optimal' ? (
                      <ShieldCheck className="w-2.5 h-2.5" />
                    ) : (
                      <ShieldAlert className="w-2.5 h-2.5" />
                    )}
                    {compatibility.label}
                  </div>
                </div>

                <div className="flex items-center justify-between text-[10px] text-gray-500 font-mono gap-2">
                  <span>
                    {model.sizeGb.toFixed(1)} GB • {model.repoId}
                  </span>
                  <div className="flex items-center gap-2">
                    {installedPath && <span className="inline-flex items-center gap-1 text-emerald-400">Installed</span>}
                    {isLocked && (
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <Lock className="w-3 h-3" />
                        Locked
                      </span>
                    )}
                    {installedPath && (
                      <button
                        onClick={(event) => {
                          event.stopPropagation();
                          void deleteModel(model);
                        }}
                        className="inline-flex items-center gap-1 text-gray-400 hover:text-red-300"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    )}
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        void downloadAndLaunch(model);
                      }}
                      className="inline-flex items-center gap-1 text-[#00f2ff] hover:underline disabled:opacity-60"
                      disabled={isDownloading && selectedModel?.id !== model.id}
                    >
                      {modelStatus === 'running' && selectedModel?.id === model.id ? (
                        <>
                          <Play className="w-3 h-3" />
                          Running
                        </>
                      ) : installedPath ? (
                        <>
                          <Play className="w-3 h-3" />
                          Launch
                        </>
                      ) : (
                        <>
                          <Download className="w-3 h-3" />
                          Download
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {isDownloading && (
        <section className="mt-auto p-4 bg-black border border-[#252525] rounded-xl">
          <div className="flex justify-between text-[10px] text-gray-400 mb-2 uppercase font-bold tracking-widest">
            <span>{selectedModel?.name || 'Downloading model...'}</span>
            <span className="text-[#00f2ff]">{downloadProgress}%</span>
          </div>
          <div className="h-1 w-full bg-gray-900 rounded-full overflow-hidden">
            <div className="h-full bg-[#00f2ff] transition-all duration-300" style={{ width: `${downloadProgress}%` }} />
          </div>
        </section>
      )}

      {displayModels.length === 0 && search.trim().length >= 2 && !searchLoading && (
        <div className="text-[10px] text-gray-500 font-mono break-all">
          No GGUF results matched your Hugging Face search.
        </div>
      )}

      {downloadPath && (
        <div className="text-[10px] text-gray-500 font-mono break-all">
          Cached path: {downloadPath}
        </div>
      )}
    </div>
  );
};
