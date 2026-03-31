'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Send, Sparkles, User } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useModelStore } from '@/store/useModelStore';

type ChatMessage = {
  role: 'assistant' | 'user';
  content: string;
};

type DownloadProgressEvent = {
  model_id: string;
  model_name: string;
  progress: number;
  status: string;
  local_path: string | null;
};

type GenerateResponse = {
  session_id: string;
  content: string;
};

export default function Chat() {
  const {
    hardware,
    systemSpecs,
    selectedModel,
    activeModel,
    sessionId,
    setSystemSpecs,
    setHfToken,
    setLlamaServerPath,
    setDownloadProgress,
    setDownloadPath,
    setSessionId,
    setLaunchError,
    modelStatus,
    launchError,
  } = useModelStore();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content:
        '### TurboLM Initialized\n\nTurboQuant controls are online. Select a model from the library, download it, then start chatting locally.',
    },
  ]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const loadBootstrapData = async () => {
      try {
        const [specs, token, llamaServerPath] = await Promise.all([
          invoke('get_system_specs') as Promise<{
            cpu_model: string;
            ram_total: number;
            gpu_model: string | null;
            vram_total: number | null;
          }>,
          invoke('get_hf_token') as Promise<string | null>,
          invoke('get_llama_server_path') as Promise<string | null>,
        ]);

        setSystemSpecs(specs);
        if (token) {
          setHfToken(token);
        }
        setLlamaServerPath(llamaServerPath);
      } catch (error) {
        console.error(error);
      }
    };

    void loadBootstrapData();
  }, [setHfToken, setSystemSpecs]);

  useEffect(() => {
    let mounted = true;

    const setupListeners = async () => {
      const unlistenDownload = await listen<DownloadProgressEvent>('model-download-progress', (event) => {
        if (!mounted) return;
        setDownloadProgress(event.payload.progress, event.payload.local_path);
      });

      const unlistenComplete = await listen<DownloadProgressEvent>('model-download-complete', (event) => {
        if (!mounted) return;
        setDownloadProgress(100, event.payload.local_path);
        setDownloadPath(event.payload.local_path);
      });

      const unlistenError = await listen<string>('model-launch-error', (event) => {
        if (!mounted) return;
        setLaunchError(event.payload);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: `**Launch error**: ${event.payload}`,
          },
        ]);
      });

      return () => {
        unlistenDownload();
        unlistenComplete();
        unlistenError();
      };
    };

    const cleanupPromise = setupListeners();

    return () => {
      mounted = false;
      cleanupPromise.then((cleanup) => cleanup()).catch(() => undefined);
    };
  }, [setDownloadPath, setDownloadProgress, setLaunchError]);

  const sendMessage = async () => {
    const prompt = input.trim();
    if (!prompt || pending) return;

    if (!selectedModel || !sessionId) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'Select and launch a model from the library before sending messages.',
        },
      ]);
      return;
    }

    const nextMessages: ChatMessage[] = [...messages, { role: 'user', content: prompt }];
    setMessages(nextMessages);
    setInput('');
    setPending(true);
    setLaunchError(null);

    try {
      const response = await invoke<GenerateResponse>('generate_response', {
        request: {
          session_id: sessionId,
          prompt,
        },
      });

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: response.content,
        },
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Generation failed.';
      setLaunchError(message);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `**Generation error**: ${message}`,
        },
      ]);
    } finally {
      setPending(false);
    }
  };

  const modelTitle = selectedModel?.name ?? activeModel ?? 'No model selected';
  const vramGb = systemSpecs?.vram_total ? systemSpecs.vram_total / (1024 ** 3) : 0;

  return (
    <div className="flex flex-col h-full bg-[rgba(10,10,10,0.3)]">
      <div className="border-b border-[#252525] bg-[#101010] px-6 py-3 flex items-center justify-between gap-4">
        <div>
          <div className="text-[10px] uppercase tracking-[0.35em] text-gray-500 font-bold">Active Session</div>
          <div className="text-sm font-bold text-white">{modelTitle}</div>
        </div>
        <div className="text-[10px] uppercase tracking-widest text-gray-500 flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${modelStatus === 'running' ? 'bg-emerald-400' : 'bg-gray-600'}`} />
          {modelStatus}
        </div>
      </div>

      {!selectedModel && messages.length <= 1 && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md text-center p-8 bg-[#111111] border border-[#252525] rounded-3xl">
          <div className="w-16 h-16 bg-[#00f2ff]/10 rounded-full flex items-center justify-center mx-auto mb-6">
            <Sparkles className="w-8 h-8 text-[#00f2ff]" />
          </div>
          <h2 className="text-2xl font-black text-white mb-2 tracking-tighter">Ready for Inference</h2>
          <p className="text-sm text-gray-500 leading-relaxed mb-6">
            Select a model from the library to begin. TurboQuant will optimize for {systemSpecs?.gpu_model || hardware.gpu_model || 'your hardware'}.
          </p>
          <div className="flex items-center gap-2 justify-center text-[10px] font-bold text-[#bc13fe] uppercase tracking-widest">
            <AlertCircle className="w-3 h-3" />
            Low VRAM detected? Increase KV-Cache Compression.
          </div>
        </div>
      )}

      {launchError && (
        <div className="mx-6 mt-4 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-sm text-red-200">
          {launchError}
        </div>
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-8 space-y-8 scrollbar-hide">
        {messages.map((m, i) => (
          <div
            key={`${i}-${m.role}`}
            className={`flex gap-6 animate-in slide-in-from-bottom-2 duration-300 ${
              m.role === 'user' ? 'justify-end' : 'justify-start'
            }`}
          >
            {m.role === 'assistant' && (
              <div className="w-10 h-10 rounded-2xl bg-[#00f2ff]/10 border border-[#00f2ff]/30 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5 text-[#00f2ff]" />
              </div>
            )}
          <div
            className={`max-w-[80%] p-5 rounded-2xl border ${
              m.role === 'user'
                ? 'bg-[#bc13fe]/10 border-[#bc13fe]/30 text-white rounded-tr-none'
                : 'bg-[#1a1a1a] border-[#252525] text-gray-200 rounded-tl-none'
            }`}
          >
              <div className="prose prose-invert prose-sm max-w-none font-sans leading-relaxed text-sm">
                <ReactMarkdown
                  components={{
                    code({ children, ...props }) {
                      return (
                        <code className="bg-black/50 p-1 rounded font-mono text-[#00f2ff]" {...props}>
                          {children}
                        </code>
                      );
                    },
                    pre({ children }) {
                      return <pre className="bg-black/80 p-4 rounded-xl border border-[#252525] my-4 overflow-x-auto">{children}</pre>;
                    },
                  }}
                >
                  {m.content}
                </ReactMarkdown>
              </div>
            </div>
            {m.role === 'user' && (
              <div className="w-10 h-10 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                <User className="w-5 h-5 text-gray-500" />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="p-8 pt-0">
        <div className="relative group max-w-4xl mx-auto">
          <div className="relative">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void sendMessage())}
              placeholder={selectedModel ? 'Type a message...' : 'Select a model to enable chat...'}
              className="w-full bg-[#0d0d0d] border border-[#252525] rounded-2xl pl-6 pr-16 py-5 text-sm focus:outline-none focus:border-[#00f2ff] transition-colors resize-none min-h-[64px]"
              rows={1}
              disabled={!selectedModel || pending}
            />
            <button
              onClick={() => void sendMessage()}
              className="absolute right-3 bottom-3 p-3 bg-[#00f2ff] text-black rounded-xl hover:scale-105 active:scale-95 transition-all disabled:opacity-50 disabled:hover:scale-100"
              disabled={!input.trim() || !selectedModel || pending}
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto mt-3 text-[10px] uppercase tracking-[0.3em] text-gray-500 flex items-center justify-between">
          <span>{selectedModel ? `${selectedModel.name} ready` : 'No model active'}</span>
          <span>{vramGb ? `${vramGb.toFixed(1)} GB VRAM detected` : 'VRAM unavailable'}</span>
        </div>
      </div>
    </div>
  );
}
