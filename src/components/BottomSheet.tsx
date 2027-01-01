import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  children,
  footer,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-6 bg-black/50 backdrop-blur-[2px] animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md md:max-w-lg bg-white dark:bg-[#1E1E1E] rounded-t-[28px] md:rounded-3xl shadow-2xl max-h-[88vh] md:max-h-[82vh] flex flex-col animate-sheet-up overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-3 pb-1 flex justify-center shrink-0 md:hidden">
          <div className="w-10 h-1.5 rounded-full bg-[#D1D6DB] dark:bg-[#3A3A3C]" />
        </div>

        {title && (
          <div className="px-5 pt-2 pb-3 flex items-center justify-between border-b border-[#F2F4F6] dark:border-[#2C2C2E] shrink-0">
            <h2 className="text-[17px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate pr-3">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="min-w-[40px] min-h-[40px] -mr-2 flex items-center justify-center rounded-full text-[#6B7684] dark:text-[#98A2B3] hover:bg-[#F2F4F6] dark:hover:bg-[#2C2C2E] active:scale-95 transition-all"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 pb-safe border-t border-[#F2F4F6] dark:border-[#2C2C2E] bg-white dark:bg-[#1E1E1E] shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
