'use client';

import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { useModelStore, type HardwareUpdate } from '@/store/useModelStore';

export const UsageBar = () => {
  const { hardware, hardwareHistory, setHardware, systemSpecs } = useModelStore();

  useEffect(() => {
    let mounted = true;

    const setupListen = async () => {
      const unlisten = await listen<HardwareUpdate>('hardware-update', (event) => {
        if (mounted) {
          setHardware(event.payload);
        }
      });

      return unlisten;
    };

    const unlistenPromise = setupListen();

    return () => {
      mounted = false;
      unlistenPromise.then((fn) => fn());
    };
  }, [setHardware]);

  const data = hardwareHistory.length > 1 ? hardwareHistory : [hardwareHistory[0] ?? {
    timestamp: Date.now(),
    cpu_usage: hardware.cpu_usage,
    ram_usage: hardware.ram_usage,
    gpu_usage: hardware.gpu_usage ?? 0,
  }];

  const Metric = ({
    label,
    name,
    value,
    color,
  }: {
    label: string;
    name: string;
    value: number;
    color: string;
  }) => (
    <div className="flex flex-col gap-1 w-48">
      <div className="flex items-center justify-between text-[10px] uppercase font-bold text-gray-400 px-1">
        <span>{label}</span>
        <span>{Math.round(value)}%</span>
      </div>
      <div className="text-[9px] text-gray-500 px-1 truncate">{name}</div>
      <div className="relative h-1.5 w-full bg-gray-900 rounded-full overflow-hidden border border-gray-800">
        <div
          className={`h-full ${color} transition-all duration-300`}
          style={{
            width: `${Math.min(100, value)}%`,
          }}
        />
      </div>
      <div className="h-10 w-[176px]">
        <LineChart width={176} height={40} data={data}>
          <XAxis dataKey="timestamp" hide />
          <YAxis domain={[0, 100]} hide />
          <CartesianGrid stroke="rgba(255,255,255,0.035)" vertical={false} />
          <Tooltip
            cursor={{ stroke: 'rgba(255,255,255,0.05)' }}
            contentStyle={{
              background: 'rgba(10,10,10,0.95)',
              border: '1px solid rgba(255,255,255,0.08)',
              borderRadius: '12px',
              color: '#e0e0e0',
              fontSize: '12px',
            }}
          />
          <Line
            type="monotone"
            dataKey={label === 'CPU' ? 'cpu_usage' : label === 'RAM' ? 'ram_usage' : 'gpu_usage'}
            stroke={label === 'GPU' ? '#bc13fe' : label === 'RAM' ? '#10b981' : '#00f2ff'}
            strokeWidth={1.8}
            dot={false}
          />
        </LineChart>
      </div>
    </div>
  );

  return (
    <div className="flex items-center gap-5 px-6 py-1">
      <Metric
        label="CPU"
        name={systemSpecs?.cpu_model || 'Detecting CPU'}
        value={hardware.cpu_usage}
        color="bg-[#00f2ff]"
      />
      <Metric
        label="RAM"
        name={`${Math.round((hardware.ram_total || systemSpecs?.ram_total || 0) / (1024 ** 3))} GB System RAM`}
        value={hardware.ram_usage}
        color="bg-[#10b981]"
      />
      <Metric
        label="GPU"
        name={hardware.gpu_model || systemSpecs?.gpu_model || 'No discrete GPU detected'}
        value={hardware.gpu_usage ?? 0}
        color="bg-[#bc13fe]"
      />
    </div>
  );
};
