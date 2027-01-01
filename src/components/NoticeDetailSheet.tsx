import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Paperclip,
  PlusCircle,
} from 'lucide-react';
import { NoticeDetailContent, NoticeItem } from '../types/school';
import { schoolService } from '../services/schoolService';
import { BottomSheet } from './BottomSheet';
import { calculateDDay, formatDDayLabel, formatFullDate, formatShortDate } from '../utils/dateUtils';

interface NoticeDetailSheetProps {
  notice: NoticeItem | null;
  isBookmarked: boolean;
  onClose: () => void;
  onToggleBookmark: (id: string) => void;
  onAddToTodo: (notice: NoticeItem) => void;
}

export const NoticeDetailSheet: React.FC<NoticeDetailSheetProps> = ({
  notice,
  isBookmarked,
  onClose,
  onToggleBookmark,
  onAddToTodo,
}) => {
  const [liveDetail, setLiveDetail] = useState<NoticeDetailContent | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    if (!notice?.sourceUrl) {
      setLiveDetail(null);
      setLoadingDetail(false);
      return;
    }
    const controller = new AbortController();
    setLiveDetail(null);
    setLoadingDetail(true);
    void schoolService
      .fetchNoticeDetail(notice.sourceUrl, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setLiveDetail(res);
          setLoadingDetail(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadingDetail(false);
        }
      });
    return () => controller.abort();
  }, [notice?.id, notice?.sourceUrl]);

  if (!notice) return null;

  const deadlineDiff =
    notice.requiresSubmission && notice.deadline ? calculateDDay(notice.deadline) : null;
  const showDeadline = deadlineDiff !== null && deadlineDiff >= 0;
  const isBoilerplateSummary =
    /공식 홈페이지 (?:공지사항|가정통신문)\s*\(\d{4}-\d{2}-\d{2}\s*등록\)/.test(notice.summary || '');
  const displayBody = liveDetail?.bodyText?.trim() || notice.content;
  const attachments = liveDetail?.attachments || [];

  return (
    <BottomSheet
      open={Boolean(notice)}
      onClose={onClose}
      title={notice.type}
      footer={
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onToggleBookmark(notice.id)}
            className={`min-w-[50px] h-[50px] rounded-2xl flex items-center justify-center border transition-all active:scale-95 ${
              isBookmarked
                ? 'bg-[#FFF5E5] dark:bg-[#3A2B14] border-[#FF9500]/40 text-[#FF9500]'
                : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] border-transparent text-[#4E5968] dark:text-[#B0B8C1]'
            }`}
            aria-label={isBookmarked ? '북마크 해제' : '북마크 저장'}
          >
            <Bookmark className="w-5 h-5" fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={() => {
              onAddToTodo(notice);
              onClose();
            }}
            className="flex-1 h-[50px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[15px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            <PlusCircle className="w-[18px] h-[18px]" />
            <span>할 일 메모에 추가하기</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Status & Metadata */}
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {notice.isImportant && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F04452] text-white text-[11.5px] font-bold">
              필독
            </span>
          )}
          <span className="font-semibold text-[#3182F6]">{notice.type}</span>
          <span className="text-[#D1D6DB] dark:text-[#48484A]" aria-hidden="true">
            ·
          </span>
          <span className="text-[#6B7684] dark:text-[#98A2B3]">{notice.author}</span>
          <span className="text-[#D1D6DB] dark:text-[#48484A]" aria-hidden="true">
            ·
          </span>
          <span className="text-[#6B7684] dark:text-[#98A2B3] tabular-nums">
            {formatFullDate(notice.date)}
          </span>
        </div>

        {/* Title */}
        <h3 className="text-[19px] leading-[1.4] font-bold text-[#191F28] dark:text-[#F2F4F6]">
          {notice.title}
        </h3>

        {/* Deadline Bar (shown ONLY for active submission notices) */}
        {showDeadline && notice.deadline && (
          <div className="flex items-center justify-between px-4 py-3 rounded-2xl bg-[#FFF0F1] dark:bg-[#321B1D]">
            <div className="flex items-center gap-2 text-[#D92D3A] dark:text-[#FF7A85]">
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span className="text-[13.5px] font-semibold">
                제출 마감일 {formatShortDate(notice.deadline)}
              </span>
            </div>
            <span className="text-[13px] font-extrabold text-[#F04452] tabular-nums">
              {formatDDayLabel(deadlineDiff)}
            </span>
          </div>
        )}

        {/* 1-Line Key Summary (only when meaningful, not boilerplate) */}
        {notice.summary && !isBoilerplateSummary && (
          <div className="p-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#262629]">
            <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#3182F6] mb-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>핵심 1줄 요약</span>
            </div>
            <p className="text-[14.5px] leading-[1.55] font-semibold text-[#191F28] dark:text-[#F2F4F6]">
              {notice.summary}
            </p>
          </div>
        )}

        {/* Body Content */}
        <div className="p-4 rounded-2xl bg-[#F9FAFB] dark:bg-[#222225] text-[14px] leading-[1.72] text-[#333D4B] dark:text-[#D1D6DB] whitespace-pre-line select-text">
          {loadingDetail ? (
            <div className="flex items-center gap-2 py-4 justify-center text-[13px] text-[#8B95A1]">
              <Loader2 className="w-4 h-4 animate-spin text-[#3182F6]" />
              <span>학교 홈페이지 원문과 첨부파일을 불러오고 있어요</span>
            </div>
          ) : (
            displayBody
          )}
        </div>

        {/* Attachments */}
        {!loadingDetail && attachments.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#4E5968] dark:text-[#B0B8C1]">
              <Paperclip className="w-3.5 h-3.5 text-[#3182F6]" />
              <span>첨부파일 ({attachments.length})</span>
            </div>
            <div className="space-y-1.5">
              {attachments.map((file, idx) => (
                <a
                  key={`${file.url}-${idx}`}
                  href={file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] hover:bg-[#E5E8EB] dark:hover:bg-[#323236] transition-colors"
                >
                  <span className="text-[13px] font-medium text-[#191F28] dark:text-[#F2F4F6] truncate">
                    {file.name}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 text-[#3182F6] shrink-0" />
                </a>
              ))}
            </div>
          </div>
        )}

        {notice.sourceUrl && (
          <a
            href={notice.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full h-[44px] rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[13.5px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
          >
            <ExternalLink className="w-4 h-4" />
            <span>학교 홈페이지 원문 보기</span>
          </a>
        )}

        {notice.target && (
          <div className="pt-3 border-t border-[#F2F4F6] dark:border-[#2C2C2E] flex items-center justify-between text-[12.5px] text-[#8B95A1]">
            <span>대상</span>
            <span className="font-medium text-[#4E5968] dark:text-[#B0B8C1]">{notice.target}</span>
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
