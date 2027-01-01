import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  LayoutGrid,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
} from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface FirstTimeGuideSheetProps {
  open: boolean;
  onClose: () => void;
  isInstallable: boolean;
  isIOS: boolean;
  onTriggerInstall: () => Promise<void>;
  onOpenWidgetMode: () => void;
}

const GUIDE_SLIDES = [
  {
    id: 'start',
    badge: '1 / 3 · 처음 사용 가이드',
    title: '학교만 고르면 급식·시간표가 바로 떠요',
    image: '/src/assets/images/guide_school_setup_1798725032814.jpg',
    imageAlt: '스쿨데이 학교 선택과 급식 및 시간표 화면 안내 이미지',
    description:
      '내 주변 학교를 자동으로 찾거나 이름으로 검색해 학년·반만 선택하면 매일 급식(중요 메뉴 굵게 강조), 실시간 시간표, 시험 D-Day가 자동으로 정리돼요.',
    tips: [
      '구글 로그인 또는 아이디·이름·숫자 4자리 비밀번호로 간편 동기화 가능',
      '내 알레르기 식품을 등록하면 급식에서 주의 메뉴를 자동으로 알려줘요',
    ],
  },
  {
    id: 'install',
    badge: '2 / 3 · 홈 화면 앱 설치',
    title: '웹에서 바로 홈 화면 앱으로 설치해요',
    image: '/src/assets/images/guide_install_app_1798725033952.jpg',
    imageAlt: '안드로이드와 아이폰 홈 화면에 스쿨데이 앱을 추가하는 안내 이미지',
    description:
      '스토어에 가지 않아도 안드로이드와 아이폰 모두 홈 화면에 스쿨데이 아이콘을 설치해 일반 앱처럼 전체 화면으로 빠르게 실행할 수 있어요.',
    tips: [],
  },
  {
    id: 'widget',
    badge: '3 / 3 · 홈 화면 위젯 & 바로가기',
    title: '설치 후 위젯 모드와 바로가기를 써보세요',
    image: '/src/assets/images/guide_home_widget_1798725036867.jpg',
    imageAlt: '급식과 시간표, 시험 D-Day가 보이는 스쿨데이 홈 화면 위젯 안내 이미지',
    description:
      '앱을 홈 화면에 설치하면 아이콘을 길게 눌러 급식·시간표·위젯 모드로 바로 이동할 수 있고, 설치 완료 후에는 이 안내 메뉴가 자동으로 사라져요.',
    tips: [
      'Android: 설치된 스쿨데이 아이콘을 길게 누르면 급식·시간표·위젯 바로가기가 나타나요',
      'iOS / Android 공통: 위젯 모드를 열어 오늘 급식과 시간표를 한 화면에 띄워둘 수 있어요',
    ],
  },
] as const;

export const FirstTimeGuideSheet: React.FC<FirstTimeGuideSheetProps> = ({
  open,
  onClose,
  isInstallable,
  isIOS,
  onTriggerInstall,
  onOpenWidgetMode,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [platformTab, setPlatformTab] = useState<'android' | 'ios'>(isIOS ? 'ios' : 'android');
  const [installing, setInstalling] = useState(false);

  const current = GUIDE_SLIDES[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === GUIDE_SLIDES.length - 1;

  const handleInstallClick = async () => {
    setInstalling(true);
    try {
      await onTriggerInstall();
    } finally {
      setInstalling(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="처음 사용 · 앱 설치 안내"
      footer={
        <div className="flex items-center gap-2">
          {!isFirst && (
            <button
              type="button"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              className="h-[48px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[14px] font-bold text-[#4E5968] dark:text-[#B0B8C1] flex items-center gap-1 active:scale-95 transition-transform"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>이전</span>
            </button>
          )}
          {isLast ? (
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-[48px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[15px] font-bold active:scale-[0.98] transition-all"
            >
              스쿨데이 시작하기
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStepIndex((i) => Math.min(GUIDE_SLIDES.length - 1, i + 1))}
              className="flex-1 h-[48px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[15px] font-bold flex items-center justify-center gap-1 active:scale-[0.98] transition-all"
            >
              <span>다음 안내 보기</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {/* Progress Dots */}
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-bold text-[#3182F6]">{current.badge}</span>
          <div className="flex items-center gap-1.5">
            {GUIDE_SLIDES.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`${idx + 1}단계로 이동`}
                onClick={() => setStepIndex(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIndex
                    ? 'w-5 bg-[#3182F6]'
                    : 'w-1.5 bg-[#D1D6DB] dark:bg-[#48484A]'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Visual Illustration */}
        <div className="rounded-3xl overflow-hidden bg-[#F2F4F6] dark:bg-[#242427] aspect-video">
          <img
            src={current.image}
            alt={current.imageAlt}
            className="w-full h-full object-cover"
          />
        </div>

        {/* Title & Copy */}
        <div>
          <h3 className="text-[18px] leading-[1.38] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
            {current.title}
          </h3>
          <p className="mt-1.5 text-[13.5px] leading-[1.6] text-[#4E5968] dark:text-[#B0B8C1]">
            {current.description}
          </p>
        </div>

        {/* Step-specific interactive cards */}
        {current.id === 'install' ? (
          <div className="space-y-3">
            {isInstallable && (
              <button
                type="button"
                disabled={installing}
                onClick={handleInstallClick}
                className="w-full h-[48px] rounded-2xl bg-[#191F28] dark:bg-[#F2F4F6] text-white dark:text-[#121212] text-[14.5px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                <span>{installing ? '설치 준비 중...' : '지금 바로 홈 화면에 설치하기'}</span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#F2F4F6] dark:bg-[#262629]">
              <button
                type="button"
                onClick={() => setPlatformTab('android')}
                className={`h-[36px] rounded-xl text-[13px] font-bold transition-all ${
                  platformTab === 'android'
                    ? 'bg-white dark:bg-[#323236] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                    : 'text-[#6B7684] dark:text-[#98A2B3]'
                }`}
              >
                Android (크롬·삼성)
              </button>
              <button
                type="button"
                onClick={() => setPlatformTab('ios')}
                className={`h-[36px] rounded-xl text-[13px] font-bold transition-all ${
                  platformTab === 'ios'
                    ? 'bg-white dark:bg-[#323236] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                    : 'text-[#6B7684] dark:text-[#98A2B3]'
                }`}
              >
                iPhone · iPad (Safari)
              </button>
            </div>

            {platformTab === 'android' ? (
              <ol className="p-4 rounded-2xl bg-[#F7F8FA] dark:bg-[#242427] space-y-2.5 text-[13px] text-[#333D4B] dark:text-[#D1D6DB]">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#3182F6] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    브라우저 우측 상단 <MoreVertical className="inline w-3.5 h-3.5 -mt-0.5" /> 메뉴를 누르세요.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#3182F6] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    <strong className="font-bold text-[#191F28] dark:text-white">
                      앱 설치
                    </strong>{' '}
                    또는{' '}
                    <strong className="font-bold text-[#191F28] dark:text-white">
                      홈 화면에 추가
                    </strong>
                    를 선택하면 완료예요.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="p-4 rounded-2xl bg-[#F7F8FA] dark:bg-[#242427] space-y-2.5 text-[13px] text-[#333D4B] dark:text-[#D1D6DB]">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#3182F6] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Safari 하단의 <Share className="inline w-3.5 h-3.5 text-[#3182F6] -mt-0.5" />{' '}
                    <strong className="font-bold text-[#191F28] dark:text-white">공유</strong> 버튼을 누르세요.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#3182F6] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    메뉴를 아래로 내려{' '}
                    <PlusSquare className="inline w-3.5 h-3.5 text-[#3182F6] -mt-0.5" />{' '}
                    <strong className="font-bold text-[#191F28] dark:text-white">
                      홈 화면에 추가
                    </strong>
                    를 누른 뒤 우측 상단 <strong className="font-bold">추가</strong>를 탭하세요.
                  </span>
                </li>
              </ol>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <ul className="p-4 rounded-2xl bg-[#F7F8FA] dark:bg-[#242427] space-y-2 text-[13px] text-[#333D4B] dark:text-[#D1D6DB]">
              {current.tips.map((tip) => (
                <li key={tip} className="flex items-start gap-2">
                  <Smartphone className="w-4 h-4 text-[#3182F6] shrink-0 mt-0.5" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>

            {current.id === 'widget' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWidgetMode();
                }}
                className="w-full h-[46px] rounded-2xl bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6] text-[13.5px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                <LayoutGrid className="w-4 h-4" />
                <span>홈 위젯 모드 바로 체험해 보기</span>
              </button>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
