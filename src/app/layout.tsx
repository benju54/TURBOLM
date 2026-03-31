import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { UsageBar } from "@/components/UsageBar";
import { Sidebar } from "@/components/Sidebar";
import { ModelLibrary } from "@/components/ModelLibrary";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "TurboLM",
  description: "High-performance desktop LLM runner",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`${inter.className} bg-[#0d0d0d] text-[#e0e0e0] h-screen flex flex-col overflow-hidden`}>
        {/* Top Navigation */}
        <header className="h-14 border-b border-[#252525] flex items-center justify-between px-6 bg-[#111111] shrink-0 z-50">
          <div className="flex items-center gap-4">
            <span className="text-xl font-black tracking-tighter text-[#00f2ff]">TURBO<span className="text-white">LM</span></span>
            <div className="h-6 w-[1px] bg-[#252525] mx-2" />
            <UsageBar />
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-[10px] font-mono font-bold text-gray-500 tracking-widest">
              <div className="w-2 h-2 rounded-full bg-[#00f2ff]" />
              ENGINE READY
            </div>
          </div>
        </header>

        {/* Main Content */}
        <div className="flex flex-1 overflow-hidden">
          {/* Left Sidebar - Settings */}
          <aside className="w-[300px] border-r border-[#252525] bg-[rgba(15,15,15,0.5)] p-4 overflow-y-auto shrink-0 hidden md:block">
            <Sidebar />
          </aside>

          {/* Main Area - Chat */}
          <main className="flex-1 overflow-hidden relative bg-[#0d0d0d]">
            {children}
          </main>

          {/* Right Sidebar - Library */}
          <aside className="w-[320px] border-l border-[#252525] bg-[rgba(15,15,15,0.5)] p-4 overflow-y-auto shrink-0 hidden lg:block">
            <ModelLibrary />
          </aside>
        </div>
      </body>
    </html>
  );
}
