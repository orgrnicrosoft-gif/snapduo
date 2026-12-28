import type { ReactNode } from 'react';

interface PhoneShellProps {
  children: ReactNode;
}

export function PhoneShell({ children }: PhoneShellProps) {
  return (
    <div className="h-[100dvh] w-full bg-zinc-950 md:bg-[radial-gradient(ellipse_at_top,_#1f1f27_0%,_#09090b_65%)] flex items-center justify-center overflow-hidden">
      <div className="relative w-full h-full md:w-[412px] md:h-[min(860px,94dvh)] md:rounded-[40px] md:border-[8px] md:border-zinc-900 md:shadow-[0_30px_90px_rgba(0,0,0,0.85)] bg-black overflow-hidden flex flex-col">
        {children}
      </div>
    </div>
  );
}
