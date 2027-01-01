import React from 'react';
import {
  Bell,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Cloud,
  Home,
  LayoutGrid,
  Settings,
  UtensilsCrossed,
} from 'lucide-react';
import { AuthUser, TabKey, UserProfile } from '../types/school';

interface BottomNavProps {
  activeTab: TabKey;
  onChangeTab: (tab: TabKey) => void;
  unreadImportantCount: number;
  incompleteTodoCount: number;
  profile: UserProfile;
  authUser: AuthUser | null;
  showWebGuide: boolean;
  onOpenWebGuide: () => void;
  onOpenSchoolPicker: () => void;
  onOpenSettings: () => void;
}

const MOBILE_NAV_ITEMS: Array<{
  key: TabKey;
  label: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  { key: 'home', label: '홈', icon: Home },
  { key: 'meal', label: '급식', icon: UtensilsCrossed },
  { key: 'notice', label: '공지', icon: Bell },
  { key: 'schedule', label: '시간표', icon: CalendarDays },
  { key: 'tools', label: '도구', icon: LayoutGrid },
];

const SIDEBAR_NAV_ITEMS: Array<{
  key: TabKey;
  label: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  ...MOBILE_NAV_ITEMS,
  { key: 'more', label: '설정', icon: Settings },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onChangeTab,
  unreadImportantCount,
  incompleteTodoCount,
  profile,
  authUser,
  showWebGuide,
  onOpenWebGuide,
  onOpenSchoolPicker,
  onOpenSettings,
}) => {
  return (
    <>
      {/* Mobile Portrait Bottom Navigation Bar (< md) */}
      <nav
        aria-label="하단 내비게이션"
        className="md:hidden fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md z-40 bg-white/92 dark:bg-[#1E1E1E]/92 backdrop-blur-xl border-t border-[#E5E8EB] dark:border-[#2C2C2E] pb-safe"
      >
        <div className="grid grid-cols-5 h-[62px] px-1">
          {MOBILE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key;
            const showNoticeCount = item.key === 'notice' && unreadImportantCount > 0;
            const showTodoCount = item.key === 'tools' && incompleteTodoCount > 0 && !isActive;

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onChangeTab(item.key)}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] rounded-xl transition-colors active:scale-95 ${
                  isActive
                    ? 'text-[#3182F6]'
                    : 'text-[#8B95A1] dark:text-[#7C8590] hover:text-[#4E5968] dark:hover:text-[#B0B8C1]'
                }`}
              >
                <div className="relative">
                  <Icon className="w-[22px] h-[22px]" strokeWidth={isActive ? 2.3 : 1.85} />
                  {showNoticeCount && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#F04452] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadImportantCount > 9 ? '9+' : unreadImportantCount}
                    </span>
                  )}
                  {showTodoCount && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#3182F6] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {incompleteTodoCount > 9 ? '9+' : incompleteTodoCount}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10.5px] leading-none whitespace-nowrap ${
                    isActive ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Landscape Tablet & Desktop Side Navigation Rail (md+) */}
      <aside
        aria-label="태블릿 사이드 내비게이션"
        className="hidden md:flex fixed inset-y-0 left-0 w-[232px] lg:w-[252px] z-40 flex-col justify-between bg-white dark:bg-[#19191B] border-r border-[#E5E8EB] dark:border-[#262629] px-4 py-6"
      >
        <div>
          {/* Brand */}
          <div className="px-2 flex items-center gap-2.5 mb-5">
            <img
              src="/pwa-192x192.png"
              alt="스쿨데이 아이콘"
              className="w-8 h-8 rounded-xl object-cover shrink-0 shadow-xs"
            />
            <span className="text-[18px] font-extrabold tracking-tight text-[#191F28] dark:text-[#F2F4F6]">
              스쿨데이
            </span>
          </div>

          {/* Quick School Switcher Card */}
          <button
            type="button"
            onClick={onOpenSchoolPicker}
            className="w-full mb-5 px-3.5 py-3 rounded-2xl bg-[#F6F7F9] dark:bg-[#242427] hover:bg-[#ECEFF3] dark:hover:bg-[#2C2C30] text-left transition-colors active:scale-[0.99]"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[14px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                {profile.school.schoolName}
              </span>
              <ChevronDown className="w-4 h-4 text-[#8B95A1] shrink-0" />
            </div>
            <p className="mt-0.5 text-[12px] font-medium text-[#6B7684] dark:text-[#98A2B3] tabular-nums">
              {profile.grade}학년 {profile.classNum}반
            </p>
          </button>

          {/* Navigation Items */}
          <nav className="space-y-1">
            {SIDEBAR_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              const showNoticeCount = item.key === 'notice' && unreadImportantCount > 0;
              const showTodoCount = item.key === 'tools' && incompleteTodoCount > 0;

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onChangeTab(item.key)}
                  className={`w-full h-[46px] px-3.5 rounded-2xl flex items-center justify-between transition-all active:scale-[0.98] ${
                    isActive
                      ? 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] font-bold'
                      : 'text-[#4E5968] dark:text-[#B0B8C1] hover:bg-[#F6F7F9] dark:hover:bg-[#242427] font-semibold'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-[20px] h-[20px] shrink-0" strokeWidth={isActive ? 2.3 : 1.9} />
                    <span className="text-[14.5px] truncate">{item.label}</span>
                  </div>
                  {showNoticeCount && (
                    <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#F04452] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                      {unreadImportantCount > 9 ? '9+' : unreadImportantCount}
                    </span>
                  )}
                  {showTodoCount && (
                    <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#3182F6] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                      {incompleteTodoCount > 9 ? '9+' : incompleteTodoCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Web-Only Guide & Account Summary */}
        <div className="space-y-2">
          {showWebGuide && (
            <button
              type="button"
              onClick={onOpenWebGuide}
              className="w-full px-3.5 py-2.5 rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] hover:bg-[#DCEAFE] dark:hover:bg-[#223554] text-[#3182F6] flex items-center gap-2.5 text-left transition-colors active:scale-[0.98]"
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <p className="text-[12.5px] font-bold truncate">처음 사용 · 앱 설치 안내</p>
                <p className="text-[11px] text-[#3182F6]/80 truncate">홈 화면 추가·위젯 가이드</p>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full px-3.5 py-3 rounded-2xl bg-[#F6F7F9] dark:bg-[#242427] hover:bg-[#ECEFF3] dark:hover:bg-[#2C2C30] flex items-center gap-2.5 text-left transition-colors"
          >
            {authUser ? (
              <>
                <div className="w-8 h-8 rounded-full bg-[#3182F6] text-white text-[13px] font-bold flex items-center justify-center shrink-0">
                  {authUser.photoInitial}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                    {authUser.displayName}
                  </p>
                  <p className="text-[11px] text-[#3182F6] font-semibold">
                    {authUser.provider === 'custom' ? '아이디 동기화 중' : '구글 동기화 중'}
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="w-8 h-8 rounded-full bg-[#E5E8EB] dark:bg-[#323236] text-[#6B7684] dark:text-[#98A2B3] flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-[#191F28] dark:text-[#F2F4F6] truncate">
                    비회원 이용 중
                  </p>
                  <p className="text-[11px] text-[#8B95A1]">로그인 없이 모든 메뉴 사용 가능</p>
                </div>
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  );
};
