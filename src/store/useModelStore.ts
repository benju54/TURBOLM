import { create } from 'zustand';

export interface HardwareUpdate {
  cpu_usage: number;
  ram_usage: number;
  ram_total: number;
  gpu_usage: number | null;
  vram_usage: number | null;
  vram_total: number | null;
  gpu_model: string | null;
}

export interface SystemSpecs {
  cpu_model: string;
  ram_total: number;
  gpu_model: string | null;
  vram_total: number | null;
}

export interface HardwareSample {
  timestamp: number;
  cpu_usage: number;
  ram_usage: number;
  gpu_usage: number;
}

export interface ModelDescriptor {
  id: string;
  name: string;
  repoId: string;
  sizeGb: number;
  requiredVramGb: number;
  gated: boolean;
  description: string;
}

export interface TurboConfig {
  bitDepth: number;
  kvCacheCompression: number;
  enableQjl: boolean;
  targetDevice: string;
  rotationMode: string;
  temperature: number;
  topP: number;
}

type ModelStatus = 'idle' | 'selected' | 'downloading' | 'ready' | 'launching' | 'running' | 'error';

interface ModelStore {
  hardware: HardwareUpdate;
  hardwareHistory: HardwareSample[];
  systemSpecs: SystemSpecs | null;
  setSystemSpecs: (specs: SystemSpecs) => void;
  setHardware: (stats: HardwareUpdate) => void;
  hfToken: string;
  setHfToken: (token: string) => void;
  llamaServerPath: string | null;
  setLlamaServerPath: (path: string | null) => void;
  activeModel: string | null;
  setActiveModel: (model: string | null) => void;
  selectedModel: ModelDescriptor | null;
  setSelectedModel: (model: ModelDescriptor | null) => void;
  modelStatus: ModelStatus;
  setModelStatus: (status: ModelStatus) => void;
  sessionId: string | null;
  setSessionId: (sessionId: string | null) => void;
  isDownloading: boolean;
  downloadProgress: number;
  downloadPath: string | null;
  setDownloadProgress: (progress: number, path?: string | null) => void;
  setDownloadPath: (path: string | null) => void;
  launchError: string | null;
  setLaunchError: (error: string | null) => void;
  turboConfig: TurboConfig;
  setTurboConfig: (config: Partial<TurboConfig>) => void;
  autoOptimize: () => void;
}

const initialHardware: HardwareUpdate = {
  cpu_usage: 0,
  ram_usage: 0,
  ram_total: 0,
  gpu_usage: 0,
  vram_usage: 0,
  vram_total: 0,
  gpu_model: null,
};

const initialTurboConfig: TurboConfig = {
  bitDepth: 4,
  kvCacheCompression: 1.0,
  enableQjl: true,
  targetDevice: 'GPU',
  rotationMode: 'static',
  temperature: 0.7,
  topP: 0.9,
};

export const useModelStore = create<ModelStore>((set, get) => ({
  hardware: initialHardware,
  hardwareHistory: [],
  systemSpecs: null,
  setSystemSpecs: (specs) => set({ systemSpecs: specs }),
  setHardware: (stats) =>
    set((state) => {
      const nextPoint: HardwareSample = {
        timestamp: Date.now(),
        cpu_usage: stats.cpu_usage,
        ram_usage: stats.ram_usage,
        gpu_usage: stats.gpu_usage ?? 0,
      };

      return {
        hardware: stats,
        hardwareHistory: [...state.hardwareHistory, nextPoint].slice(-45),
      };
  }),
  hfToken: '',
  setHfToken: (token) => set({ hfToken: token }),
  llamaServerPath: null,
  setLlamaServerPath: (path) => set({ llamaServerPath: path }),
  activeModel: null,
  setActiveModel: (model) => set({ activeModel: model }),
  selectedModel: null,
  setSelectedModel: (model) =>
    set({
      selectedModel: model,
      activeModel: model ? model.name : null,
      modelStatus: model ? 'selected' : 'idle',
      launchError: null,
    }),
  modelStatus: 'idle',
  setModelStatus: (status) => set({ modelStatus: status }),
  sessionId: null,
  setSessionId: (sessionId) => set({ sessionId }),
  isDownloading: false,
  downloadProgress: 0,
  downloadPath: null,
  setDownloadProgress: (progress, path = null) =>
    set({
      downloadProgress: progress,
      downloadPath: path ?? get().downloadPath,
      isDownloading: progress > 0 && progress < 100,
      modelStatus: progress === 100 ? 'ready' : progress > 0 ? 'downloading' : get().modelStatus,
    }),
  setDownloadPath: (path) => set({ downloadPath: path }),
  launchError: null,
  setLaunchError: (error) => set({ launchError: error, modelStatus: error ? 'error' : get().modelStatus }),
  turboConfig: initialTurboConfig,
  setTurboConfig: (config) => set((state) => ({ turboConfig: { ...state.turboConfig, ...config } })),
  autoOptimize: () =>
    set((state) => {
      const vram = state.systemSpecs?.vram_total ? state.systemSpecs.vram_total / (1024 ** 3) : 0;

      if (vram >= 24) {
        return {
          turboConfig: {
            ...state.turboConfig,
            bitDepth: 8,
            kvCacheCompression: 1.0,
            enableQjl: true,
            targetDevice: 'GPU',
            rotationMode: 'static',
          },
        };
      }

      if (vram >= 12) {
        return {
          turboConfig: {
            ...state.turboConfig,
            bitDepth: 4,
            kvCacheCompression: 1.5,
            enableQjl: true,
            targetDevice: 'GPU',
            rotationMode: 'static',
          },
        };
      }

      return {
        turboConfig: {
          ...state.turboConfig,
          bitDepth: 4,
          kvCacheCompression: 2.5,
          enableQjl: true,
          targetDevice: 'CPU',
          rotationMode: 'dynamic',
        },
      };
    }),
}));
