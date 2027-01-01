import React from 'react';
import { Clock, RefreshCw } from 'lucide-react';

interface StaleDataBadgeProps {
  onRefresh: () => void;
  refreshing?: boolean;
  message?: string;
}

export const StaleDataBadge: React.FC<StaleDataBadgeProps> = ({
  onRefresh,
  refreshing = false,
  message = '네트워크 지연으로 이전 저장 데이터를 표시 중입니다',
}) => {
  return (
    <div
      role="status"
      className="px-3.5 py-2 rounded-2xl bg-[#F2F4F6] dark:bg-[#232326] border border-[#E5E8EB] dark:border-[#323236] flex items-center justify-between gap-2.5"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <Clock className="w-3.5 h-3.5 text-[#6B7684] dark:text-[#98A2B3] shrink-0" />
        <span className="text-[12px] font-medium text-[#4E5968] dark:text-[#B0B8C1] truncate">
          {message}
        </span>
      </div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        aria-label="새로고침"
        className="shrink-0 h-[28px] px-2.5 rounded-xl bg-white dark:bg-[#2C2C2E] text-[11.5px] font-bold text-[#3182F6] flex items-center gap-1 shadow-xs active:scale-95 transition-transform disabled:opacity-60"
      >
        <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
        <span>새로고침</span>
      </button>
    </div>
  );
};
