import React from 'react';
import { RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error('App ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#F2F4F6] dark:bg-[#121212] flex items-center justify-center p-6">
          <div className="w-full max-w-sm bg-white dark:bg-[#1E1E1E] rounded-3xl p-6 text-center shadow-lg">
            <h1 className="text-[18px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
              잠시 문제가 발생했어요
            </h1>
            <p className="mt-2 text-[13.5px] text-[#6B7684] dark:text-[#98A2B3] leading-relaxed">
              화면을 새로고침하면 정상적으로 이어서 사용할 수 있어요.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 w-full h-[46px] rounded-2xl bg-[#3182F6] text-white text-[14.5px] font-bold flex items-center justify-center gap-2 active:scale-95 transition-transform"
            >
              <RefreshCw className="w-4 h-4" />
              <span>새로고침</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
