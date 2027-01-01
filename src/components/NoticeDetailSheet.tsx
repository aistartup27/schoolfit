import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  CalendarClock,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Paperclip,
  PlusCircle,
  X,
} from 'lucide-react';
import { NoticeAttachment, NoticeDetailContent, NoticeItem } from '../types/school';
import { schoolService } from '../services/schoolService';
import { BottomSheet } from './BottomSheet';
import { calculateDDay, formatDDayLabel, formatFullDate, formatShortDate } from '../utils/dateUtils';

function detectFileKind(file: NoticeAttachment): 'pdf' | 'image' | 'office' | 'hwp' | 'other' {
  const target = `${file.name} ${file.url}`.toLowerCase();
  if (/\.pdf(?:\b|$|\?)/.test(target)) return 'pdf';
  if (/\.(?:png|jpe?g|gif|webp|bmp)(?:\b|$|\?)/.test(target)) return 'image';
  if (/\.(?:docx?|xlsx?|pptx?)(?:\b|$|\?)/.test(target)) return 'office';
  if (/\.hwpx?(?:\b|$|\?)/.test(target)) return 'hwp';
  return 'other';
}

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
  const [previewFile, setPreviewFile] = useState<NoticeAttachment | null>(null);

  useEffect(() => {
    setPreviewFile(null);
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

        {/* Attachments with Inline File Preview */}
        {!loadingDetail && attachments.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#4E5968] dark:text-[#B0B8C1]">
              <Paperclip className="w-3.5 h-3.5 text-[#3182F6]" />
              <span>첨부파일 ({attachments.length})</span>
            </div>
            <div className="space-y-2">
              {attachments.map((file, idx) => {
                const isPreviewing = previewFile?.url === file.url;
                return (
                  <div
                    key={`${file.url}-${idx}`}
                    className="rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FileText className="w-4 h-4 text-[#3182F6] shrink-0" />
                        <span className="text-[13px] font-semibold text-[#191F28] dark:text-[#F2F4F6] truncate">
                          {file.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewFile(isPreviewing ? null : file)}
                          className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold flex items-center gap-1 transition-colors ${
                            isPreviewing
                              ? 'bg-[#3182F6] text-white'
                              : 'bg-white dark:bg-[#1E1E1E] text-[#3182F6] hover:bg-[#EBF3FE] dark:hover:bg-[#1B2B44]'
                          }`}
                        >
                          {isPreviewing ? <X className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                          <span>{isPreviewing ? '닫기' : '미리보기'}</span>
                        </button>
                        <a
                          href={file.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${file.name} 다운로드`}
                          className="w-7 h-7 rounded-lg bg-white dark:bg-[#1E1E1E] text-[#4E5968] dark:text-[#B0B8C1] flex items-center justify-center hover:text-[#3182F6] transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    {isPreviewing && (() => {
                      const kind = detectFileKind(file);
                      const proxyUrl = `/api/neis/file-proxy?url=${encodeURIComponent(file.url)}&name=${encodeURIComponent(file.name)}`;
                      if (kind === 'image') {
                        return (
                          <div className="p-3 bg-white dark:bg-[#1A1A1D] border-t border-[#E5E8EB] dark:border-[#343438] space-y-2">
                            <img
                              src={proxyUrl}
                              alt={file.name}
                              className="w-full max-h-[380px] object-contain rounded-xl bg-[#F9FAFB] dark:bg-[#121212]"
                            />
                            <div className="flex justify-end">
                              <a
                                href={proxyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[12px] font-bold text-[#3182F6] inline-flex items-center gap-1"
                              >
                                <span>새 창에서 크게 보기</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          </div>
                        );
                      }
                      if (kind === 'pdf') {
                        return (
                          <div className="p-2.5 bg-white dark:bg-[#1A1A1D] border-t border-[#E5E8EB] dark:border-[#343438] space-y-2">
                            <iframe
                              src={proxyUrl}
                              title={file.name}
                              className="w-full h-[380px] rounded-xl border border-[#E5E8EB] dark:border-[#343438] bg-white"
                            />
                            <div className="flex justify-end px-1">
                              <a
                                href={proxyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[12px] font-bold text-[#3182F6] inline-flex items-center gap-1"
                              >
                                <span>전체 화면으로 보기</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          </div>
                        );
                      }
                      if (kind === 'office') {
                        const viewerUrl = `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(file.url)}`;
                        return (
                          <div className="p-2.5 bg-white dark:bg-[#1A1A1D] border-t border-[#E5E8EB] dark:border-[#343438] space-y-2">
                            <iframe
                              src={viewerUrl}
                              title={file.name}
                              className="w-full h-[380px] rounded-xl border border-[#E5E8EB] dark:border-[#343438] bg-white"
                            />
                            <div className="flex justify-end px-1">
                              <a
                                href={file.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[12px] font-bold text-[#3182F6] inline-flex items-center gap-1"
                              >
                                <span>원본 파일 다운로드</span>
                                <Download className="w-3 h-3" />
                              </a>
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div className="p-4 bg-white dark:bg-[#1A1A1D] border-t border-[#E5E8EB] dark:border-[#343438] text-center space-y-2.5">
                          <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] leading-relaxed">
                            {kind === 'hwp'
                              ? '한글(HWP/HWPX) 문서는 브라우저에서 직접 미리보기가 제한돼요. 아래 버튼으로 다운로드해 바로 열 수 있어요.'
                              : '이 파일 형식은 브라우저 내 미리보기를 지원하지 않아요. 다운로드해서 확인해 주세요.'}
                          </p>
                          <a
                            href={file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#3182F6] text-white text-[12.5px] font-bold"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>파일 다운로드</span>
                          </a>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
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
