import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Calendar,
  ChevronRight,
  ExternalLink,
  Globe,
  Loader2,
  Pin,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { NoticeItem, NoticeType } from '../types/school';
import {
  addDays,
  calculateDDay,
  formatDDayLabel,
  formatFullDate,
  formatShortDate,
  toDateString,
} from '../utils/dateUtils';

export type NoticePeriodPreset = '7d' | '1m' | '3m' | '6m' | '1y' | 'custom';

export interface NoticePeriodRange {
  preset: NoticePeriodPreset;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
}

export interface NoticeMetaInfo {
  homepageUrl?: string | null;
  totalAvailable?: number;
  latestDate?: string | null;
}

interface NoticeViewProps {
  schoolName: string;
  notices: NoticeItem[];
  noticesSource: 'school_web' | 'sample' | 'unavailable';
  noticesLoading: boolean;
  noticePeriod: NoticePeriodRange;
  noticeMeta: NoticeMetaInfo;
  customHomepageUrl?: string;
  readNoticeIds: string[];
  bookmarkedNoticeIds: string[];
  onChangePeriod: (next: NoticePeriodRange) => void;
  onRefreshNotices: () => void;
  onSaveCustomHomepage: (url: string) => void;
  onSelectNotice: (notice: NoticeItem) => void;
  onToggleBookmark: (id: string) => void;
}

type FilterKey = '전체' | '필독' | NoticeType;

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: '전체', label: '전체' },
  { key: '필독', label: '필독·중요' },
  { key: '가정통신문', label: '가정통신문' },
  { key: '공지사항', label: '공지사항' },
];

const PERIOD_PRESETS: Array<{ key: Exclude<NoticePeriodPreset, 'custom'>; label: string; days: number }> = [
  { key: '7d', label: '최근 7일', days: 7 },
  { key: '1m', label: '최근 1개월', days: 30 },
  { key: '3m', label: '최근 3개월', days: 90 },
  { key: '6m', label: '최근 6개월', days: 180 },
  { key: '1y', label: '최근 1년', days: 365 },
];

export function buildPresetPeriod(preset: Exclude<NoticePeriodPreset, 'custom'>): NoticePeriodRange {
  const days = PERIOD_PRESETS.find((p) => p.key === preset)?.days ?? 30;
  const today = new Date();
  return {
    preset,
    from: toDateString(addDays(today, -days)),
    to: toDateString(today),
  };
}

export const NoticeView: React.FC<NoticeViewProps> = ({
  schoolName,
  notices,
  noticesSource,
  noticesLoading,
  noticePeriod,
  noticeMeta,
  customHomepageUrl = '',
  readNoticeIds,
  bookmarkedNoticeIds,
  onChangePeriod,
  onRefreshNotices,
  onSaveCustomHomepage,
  onSelectNotice,
  onToggleBookmark,
}) => {
  const [filter, setFilter] = useState<FilterKey>('전체');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [customOpen, setCustomOpen] = useState(noticePeriod.preset === 'custom');
  const [draftFrom, setDraftFrom] = useState(noticePeriod.from);
  const [draftTo, setDraftTo] = useState(noticePeriod.to);
  const [homepageEditOpen, setHomepageEditOpen] = useState(false);
  const [homepageInput, setHomepageInput] = useState(customHomepageUrl);

  const todayStr = toDateString(new Date());

  const handleSelectPreset = (preset: Exclude<NoticePeriodPreset, 'custom'>) => {
    const next = buildPresetPeriod(preset);
    setCustomOpen(false);
    setDraftFrom(next.from);
    setDraftTo(next.to);
    onChangePeriod(next);
  };

  const handleApplyCustomPeriod = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftFrom || !draftTo) return;
    const from = draftFrom <= draftTo ? draftFrom : draftTo;
    const to = draftFrom <= draftTo ? draftTo : draftFrom;
    setDraftFrom(from);
    setDraftTo(to);
    onChangePeriod({ preset: 'custom', from, to });
  };

  const handleSubmitHomepage = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveCustomHomepage(homepageInput.trim());
    setHomepageEditOpen(false);
  };

  const filteredNotices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notices
      .filter((n) => {
        // 선택한 기간 [from, to] 내 실제 날짜 기준 필터링
        if (n.date < noticePeriod.from || n.date > noticePeriod.to) return false;
        if (filter === '필독' && !n.isImportant) return false;
        if (filter === '공지사항' && n.type !== '공지사항') return false;
        if (filter === '가정통신문' && n.type !== '가정통신문') return false;
        if (q) {
          return (
            n.title.toLowerCase().includes(q) ||
            n.summary.toLowerCase().includes(q) ||
            n.author.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (a.isImportant !== b.isImportant) return a.isImportant ? -1 : 1;
        return b.date.localeCompare(a.date);
      });
  }, [notices, filter, query, noticePeriod.from, noticePeriod.to]);

  const pinnedNotices = filteredNotices.filter((n) => n.isImportant);
  const regularNotices = filteredNotices.filter((n) => !n.isImportant);

  const isBoilerplateSummary = (summary: string) =>
    /공식 홈페이지 (?:공지사항|가정통신문)\s*\(\d{4}-\d{2}-\d{2}\s*등록\)/.test(summary);

  const renderNoticeRow = (notice: NoticeItem) => {
    const isRead = readNoticeIds.includes(notice.id);
    const isBookmarked = bookmarkedNoticeIds.includes(notice.id);
    const deadlineDiff =
      notice.requiresSubmission && notice.deadline ? calculateDDay(notice.deadline) : null;
    const showDeadline = deadlineDiff !== null && deadlineDiff >= 0;
    // 등록된 지 일주일(7일) 미만인 새 글에만 NEW 표시 (calculateDDay(date) >= -6)
    const isWithinSevenDays = calculateDDay(notice.date) >= -6;
    const showNewBadge = !isRead && isWithinSevenDays;
    const hasMeaningfulSummary = Boolean(notice.summary && !isBoilerplateSummary(notice.summary));

    return (
      <article
        key={notice.id}
        className={`group relative flex items-center gap-2 px-4 sm:px-5 py-3.5 transition-colors hover:bg-[#F9FAFB] dark:hover:bg-[#252528] ${
          isRead && !notice.isImportant ? 'opacity-75' : ''
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectNotice(notice)}
          className="flex-1 min-w-0 text-left py-0.5"
        >
          {/* Top badges row */}
          <div className="flex flex-wrap items-center gap-1.5">
            {notice.isImportant && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#F04452] text-white text-[10.5px] font-bold leading-none">
                <Pin className="w-2.5 h-2.5" />
                필독
              </span>
            )}
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold leading-none ${
                notice.type === '가정통신문'
                  ? 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] dark:text-[#60A5FA]'
                  : 'bg-[#F2F4F6] dark:bg-[#2C2C2E] text-[#4E5968] dark:text-[#B0B8C1]'
              }`}
            >
              {notice.type}
            </span>
            {showDeadline && (
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold leading-none tabular-nums ${
                  deadlineDiff <= 3
                    ? 'bg-[#FFF0F1] dark:bg-[#3A1E21] text-[#F04452]'
                    : 'bg-[#FFF5E5] dark:bg-[#3A2B14] text-[#D97706] dark:text-[#FFB340]'
                }`}
              >
                마감 {formatDDayLabel(deadlineDiff)}
              </span>
            )}
            {showNewBadge && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-extrabold text-[#3182F6] tracking-tight">
                <span className="w-1.5 h-1.5 rounded-full bg-[#3182F6]" />
                NEW
              </span>
            )}
          </div>

          {/* Title */}
          <h3 className="mt-1.5 text-[15px] leading-[1.45] font-semibold text-[#191F28] dark:text-[#F2F4F6] group-hover:text-[#3182F6] dark:group-hover:text-[#60A5FA] transition-colors line-clamp-2">
            {notice.title}
          </h3>

          {/* Only show summary when it carries real extra info */}
          {hasMeaningfulSummary && (
            <p className="mt-1 text-[13px] leading-[1.45] text-[#6B7684] dark:text-[#98A2B3] line-clamp-1">
              {notice.summary}
            </p>
          )}

          {/* Compact metadata row */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#8B95A1] tabular-nums">
            <span>{formatFullDate(notice.date)}</span>
            {notice.author && (
              <>
                <span aria-hidden="true" className="text-[#D1D6DB] dark:text-[#48484A]">
                  ·
                </span>
                <span>{notice.author}</span>
              </>
            )}
            {showDeadline && notice.deadline && (
              <>
                <span aria-hidden="true" className="text-[#D1D6DB] dark:text-[#48484A]">
                  ·
                </span>
                <span className="text-[#6B7684] dark:text-[#98A2B3]">
                  제출 {formatShortDate(notice.deadline)}까지
                </span>
              </>
            )}
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onToggleBookmark(notice.id)}
            aria-label={isBookmarked ? '북마크 해제' : '북마크 저장'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
              isBookmarked
                ? 'text-[#FF9500] bg-[#FFF5E5]/70 dark:bg-[#3A2B14]/60'
                : 'text-[#C5CCD4] dark:text-[#555558] hover:text-[#6B7684] hover:bg-[#F2F4F6] dark:hover:bg-[#2C2C2E]'
            }`}
          >
            <Bookmark className="w-[17px] h-[17px]" fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={() => onSelectNotice(notice)}
            aria-label="공지 상세 보기"
            className="hidden sm:flex w-7 h-9 items-center justify-center text-[#C5CCD4] dark:text-[#555558] group-hover:text-[#3182F6] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="animate-tab-enter pb-24 md:pb-12">
      <header className="sticky top-0 z-30 bg-[#F2F4F6]/92 dark:bg-[#121212]/92 backdrop-blur-lg px-5 md:px-2 pt-4 md:pt-6 pb-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[20px] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
              공지 · 가정통신문
            </h1>
            <p className="text-[12.5px] text-[#6B7684] dark:text-[#98A2B3] mt-0.5 flex items-center gap-1.5">
              <span>{schoolName}</span>
              <span>·</span>
              <span className="tabular-nums">
                {noticePeriod.from.replace(/-/g, '.')} ~ {noticePeriod.to.replace(/-/g, '.')}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefreshNotices}
              disabled={noticesLoading}
              aria-label="공지 새로고침"
              className="w-[40px] h-[40px] rounded-2xl bg-white dark:bg-[#1E1E1E] flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] shadow-xs dark:shadow-none active:scale-95 transition-transform disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${noticesLoading ? 'animate-spin text-[#3182F6]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen((prev) => !prev);
                if (searchOpen) setQuery('');
              }}
              aria-label="공지 검색"
              className="w-[40px] h-[40px] rounded-2xl bg-white dark:bg-[#1E1E1E] flex items-center justify-center text-[#4E5968] dark:text-[#B0B8C1] shadow-xs dark:shadow-none active:scale-95 transition-transform"
            >
              {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {searchOpen && (
          <div className="mt-3 relative animate-fade-in">
            <Search className="w-4 h-4 text-[#8B95A1] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="제목, 내용, 담당 부서 검색"
              autoFocus
              className="w-full h-[44px] pl-10 pr-9 rounded-2xl bg-white dark:bg-[#1E1E1E] text-[14px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] border border-transparent focus:border-[#3182F6] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8B95A1]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Category Filter Controls */}
        <div className="mt-3 grid grid-cols-4 gap-1.5 p-1 bg-[#E5E8EB]/75 dark:bg-[#1E1E1E] rounded-2xl">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`h-[36px] rounded-xl text-[12.5px] font-semibold whitespace-nowrap transition-all ${
                  active
                    ? 'bg-white dark:bg-[#2C2C2E] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                    : 'text-[#6B7684] dark:text-[#8B95A1]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* Period Range Selector */}
        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {PERIOD_PRESETS.map((p) => {
            const active = !customOpen && noticePeriod.preset === p.key;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => handleSelectPreset(p.key)}
                className={`shrink-0 h-[31px] px-2.5 rounded-xl text-[12px] font-semibold transition-all active:scale-95 ${
                  active
                    ? 'bg-[#3182F6] text-white'
                    : 'bg-white dark:bg-[#1E1E1E] text-[#4E5968] dark:text-[#B0B8C1]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setDraftFrom(noticePeriod.from);
              setDraftTo(noticePeriod.to);
              setCustomOpen((prev) => !prev);
            }}
            className={`shrink-0 h-[31px] px-2.5 rounded-xl text-[12px] font-semibold flex items-center gap-1 transition-all active:scale-95 ${
              customOpen || noticePeriod.preset === 'custom'
                ? 'bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212]'
                : 'bg-white dark:bg-[#1E1E1E] text-[#4E5968] dark:text-[#B0B8C1]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>기간 직접 선택</span>
          </button>
        </div>

        {customOpen && (
          <form
            onSubmit={handleApplyCustomPeriod}
            className="mt-2.5 p-3 rounded-2xl bg-white dark:bg-[#1E1E1E] flex flex-wrap items-center gap-2 shadow-xs dark:shadow-none animate-fade-in"
          >
            <input
              type="date"
              value={draftFrom}
              max={todayStr}
              onChange={(e) => setDraftFrom(e.target.value)}
              aria-label="시작일"
              className="flex-1 min-w-[125px] h-[36px] px-2.5 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[12.5px] font-medium text-[#191F28] dark:text-[#F2F4F6] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30"
            />
            <span className="text-[12px] font-bold text-[#8B95A1]">~</span>
            <input
              type="date"
              value={draftTo}
              max={todayStr}
              onChange={(e) => setDraftTo(e.target.value)}
              aria-label="종료일"
              className="flex-1 min-w-[125px] h-[36px] px-2.5 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[12.5px] font-medium text-[#191F28] dark:text-[#F2F4F6] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30"
            />
            <button
              type="submit"
              className="h-[36px] px-3.5 rounded-xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[12.5px] font-bold active:scale-95 transition-all"
            >
              불러오기
            </button>
          </form>
        )}
      </header>

      <div className="px-4 md:px-2 mt-2 space-y-4">
        {/* Source / Homepage bar */}
        <div className="px-3.5 py-2.5 rounded-2xl bg-white/80 dark:bg-[#1E1E1E] flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <div className="flex items-center gap-1.5 text-[#4E5968] dark:text-[#B0B8C1]">
            <Globe className="w-3.5 h-3.5 text-[#3182F6] shrink-0" />
            {noticesSource === 'school_web' ? (
              <span>학교 공식 홈페이지 실제 공지 연동됨</span>
            ) : (
              <span>홈페이지 주소를 연결하면 학교 실제 공지를 바로 불러와요</span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            {noticeMeta.homepageUrl && (
              <a
                href={noticeMeta.homepageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 font-semibold text-[#3182F6] hover:underline"
              >
                <span>홈페이지</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setHomepageInput(customHomepageUrl || noticeMeta.homepageUrl || '');
                setHomepageEditOpen((prev) => !prev);
              }}
              className="font-semibold text-[#6B7684] dark:text-[#98A2B3] hover:text-[#191F28] dark:hover:text-[#F2F4F6]"
            >
              {homepageEditOpen ? '닫기' : '주소 설정'}
            </button>
          </div>
        </div>

        {homepageEditOpen && (
          <form
            onSubmit={handleSubmitHomepage}
            className="p-3.5 rounded-2xl bg-white dark:bg-[#1E1E1E] space-y-2 shadow-xs dark:shadow-none animate-fade-in"
          >
            <p className="text-[12px] text-[#6B7684] dark:text-[#98A2B3]">
              {schoolName} 공식 홈페이지 주소를 입력하면 실제 공지사항·가정통신문을 날짜별로 불러와요.
            </p>
            <div className="flex gap-2">
              <input
                type="url"
                value={homepageInput}
                onChange={(e) => setHomepageInput(e.target.value)}
                placeholder="https://school.sen.hs.kr"
                className="flex-1 h-[38px] px-3 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[13px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30"
              />
              <button
                type="submit"
                className="h-[38px] px-3.5 rounded-xl bg-[#3182F6] text-white text-[12.5px] font-bold active:scale-95 transition-transform"
              >
                연결
              </button>
            </div>
          </form>
        )}

        {noticesLoading && filteredNotices.length === 0 ? (
          <div className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-10 flex flex-col items-center justify-center gap-2.5 text-[#8B95A1]">
            <Loader2 className="w-5 h-5 animate-spin text-[#3182F6]" />
            <p className="text-[13.5px] font-medium">
              선택한 기간의 공지사항을 불러오고 있어요
            </p>
          </div>
        ) : filteredNotices.length === 0 ? (
          <div className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-10 text-center">
            <p className="text-[15px] font-bold text-[#4E5968] dark:text-[#B0B8C1]">
              {noticesSource === 'unavailable'
                ? `${schoolName} 공식 공지사항을 불러오지 못했어요`
                : '선택한 기간에 등록된 공지가 없어요'}
            </p>
            <p className="mt-1.5 text-[13px] text-[#8B95A1] leading-relaxed">
              {noticesSource === 'unavailable'
                ? '학교 홈페이지 접속이 지연되거나 게시판 구조가 달라 자동 연동이 제한되었어요. 홈페이지 주소를 직접 입력하거나 공식 홈페이지에서 바로 확인해 보세요.'
                : noticeMeta.latestDate
                  ? `가장 최근 공지는 ${formatFullDate(noticeMeta.latestDate)}에 등록되었어요. 기간을 넓혀서 확인해 보세요.`
                  : '조회 기간을 최근 3개월~1년으로 넓히거나 검색어를 지워 보세요.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {noticesSource === 'unavailable' ? (
                <>
                  <button
                    type="button"
                    onClick={onRefreshNotices}
                    className="h-9 px-4 rounded-xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[13px] font-bold text-[#3182F6] active:scale-95 transition-transform"
                  >
                    다시 시도
                  </button>
                  {noticeMeta.homepageUrl && (
                    <a
                      href={noticeMeta.homepageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-4 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[13px] font-semibold text-[#4E5968] dark:text-[#C5CCD4] inline-flex items-center gap-1"
                    >
                      <span>학교 홈페이지 열기</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </>
              ) : (
                <>
                  {noticePeriod.preset !== '3m' && (
                    <button
                      type="button"
                      onClick={() => handleSelectPreset('3m')}
                      className="h-9 px-4 rounded-xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[13px] font-bold text-[#3182F6] active:scale-95 transition-transform"
                    >
                      최근 3개월 보기
                    </button>
                  )}
                  {noticePeriod.preset !== '1y' && (
                    <button
                      type="button"
                      onClick={() => handleSelectPreset('1y')}
                      className="h-9 px-4 rounded-xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[13px] font-semibold text-[#4E5968] dark:text-[#C5CCD4] active:scale-95 transition-transform"
                    >
                      최근 1년 보기
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            {pinnedNotices.length > 0 && (
              <section className="space-y-2">
                <div className="px-1.5 flex items-center justify-between">
                  <span className="text-[12.5px] font-bold text-[#F04452] flex items-center gap-1">
                    <Pin className="w-3.5 h-3.5" />
                    상단 고정 필독 ({pinnedNotices.length})
                  </span>
                </div>
                <div className="bg-white dark:bg-[#1E1E1E] rounded-3xl shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none overflow-hidden divide-y divide-[#F2F4F6] dark:divide-[#2A2A2D] ring-1 ring-[#F04452]/15">
                  {pinnedNotices.map(renderNoticeRow)}
                </div>
              </section>
            )}

            {regularNotices.length > 0 && (
              <section className="space-y-2">
                <div className="px-1.5 flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3]">
                    최근 소식 ({regularNotices.length})
                  </span>
                  <span className="text-[11.5px] text-[#8B95A1]">최신순</span>
                </div>
                <div className="bg-white dark:bg-[#1E1E1E] rounded-3xl shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none overflow-hidden divide-y divide-[#F2F4F6] dark:divide-[#2A2A2D]">
                  {regularNotices.map(renderNoticeRow)}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
};
