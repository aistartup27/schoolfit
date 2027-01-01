import React, { useMemo, useState } from 'react';
import { Calculator, Plus, Target, Trash2 } from 'lucide-react';
import { GradeAssessmentItem, GradeSubject } from '../types/school';

interface GradeCalculatorPanelProps {
  subjects: GradeSubject[];
  onChangeSubjects: (next: GradeSubject[]) => void;
}

const PRESET_SUBJECTS = ['국어', '수학', '영어', '과학', '사회', '역사'];

function createDefaultItems(): GradeAssessmentItem[] {
  return [
    { id: `item-${Date.now()}-1`, name: '중간고사', weight: 30, score: null, maxScore: 100 },
    { id: `item-${Date.now()}-2`, name: '기말고사', weight: 30, score: null, maxScore: 100 },
    { id: `item-${Date.now()}-3`, name: '수행평가 1', weight: 20, score: null, maxScore: 100 },
    { id: `item-${Date.now()}-4`, name: '수행평가 2', weight: 20, score: null, maxScore: 100 },
  ];
}

function getGradeLetter(score: number): { letter: string; tone: string } {
  if (score >= 90) return { letter: 'A', tone: 'bg-[#EBF3FE] dark:bg-[#1B2B44] text-[#3182F6]' };
  if (score >= 80) return { letter: 'B', tone: 'bg-[#ECFDF5] dark:bg-[#143326] text-[#059669] dark:text-[#34D399]' };
  if (score >= 70) return { letter: 'C', tone: 'bg-[#FFF5E5] dark:bg-[#3A2B14] text-[#D97706] dark:text-[#FFB340]' };
  if (score >= 60) return { letter: 'D', tone: 'bg-[#FFF0F1] dark:bg-[#3A1E21] text-[#F04452]' };
  return { letter: 'E', tone: 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#6B7684] dark:text-[#98A2B3]' };
}

export const GradeCalculatorPanel: React.FC<GradeCalculatorPanelProps> = ({
  subjects,
  onChangeSubjects,
}) => {
  const [selectedId, setSelectedId] = useState<string>(() => subjects[0]?.id || '');
  const [newSubjectName, setNewSubjectName] = useState('');

  const activeSubject = useMemo(() => {
    if (subjects.length === 0) return null;
    return subjects.find((s) => s.id === selectedId) || subjects[0];
  }, [subjects, selectedId]);

  const addSubject = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const nextSubj: GradeSubject = {
      id: `subj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      targetScore: 90,
      items: createDefaultItems(),
    };
    onChangeSubjects([...subjects, nextSubj]);
    setSelectedId(nextSubj.id);
    setNewSubjectName('');
  };

  const deleteSubject = (id: string) => {
    const next = subjects.filter((s) => s.id !== id);
    onChangeSubjects(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id || '');
    }
  };

  const updateSubject = (id: string, updater: (s: GradeSubject) => GradeSubject) => {
    onChangeSubjects(subjects.map((s) => (s.id === id ? updater(s) : s)));
  };

  const stats = useMemo(() => {
    if (!activeSubject) return null;
    let totalWeight = 0;
    let earnedWeighted = 0;
    let completedWeight = 0;

    for (const item of activeSubject.items) {
      const w = Math.max(0, Number(item.weight) || 0);
      const max = Math.max(1, Number(item.maxScore) || 100);
      totalWeight += w;
      if (item.score !== null && Number.isFinite(item.score)) {
        const clamped = Math.max(0, Math.min(max, item.score));
        earnedWeighted += (clamped / max) * w;
        completedWeight += w;
      }
    }

    const remainingWeight = Math.max(0, totalWeight - completedWeight);
    const projectedIfFull = earnedWeighted + remainingWeight;
    const currentAverage = completedWeight > 0 ? (earnedWeighted / completedWeight) * 100 : null;
    const neededAvg =
      remainingWeight > 0
        ? ((activeSubject.targetScore - earnedWeighted) / remainingWeight) * 100
        : null;

    return {
      totalWeight,
      earnedWeighted: Math.round(earnedWeighted * 10) / 10,
      completedWeight,
      remainingWeight,
      projectedIfFull: Math.round(projectedIfFull * 10) / 10,
      currentAverage: currentAverage !== null ? Math.round(currentAverage * 10) / 10 : null,
      neededAvg: neededAvg !== null ? Math.round(neededAvg * 10) / 10 : null,
    };
  }, [activeSubject]);

  return (
    <div className="space-y-4 animate-tab-enter">
      {/* Subject Selector Strip */}
      <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#3182F6]" />
            <h2 className="text-[15px] font-extrabold text-[#191F28] dark:text-[#F2F4F6]">
              과목별 내신 · 수행평가 계산기
            </h2>
          </div>
          <span className="text-[12px] text-[#8B95A1] tabular-nums">{subjects.length}과목</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            addSubject(newSubjectName);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={newSubjectName}
            onChange={(e) => setNewSubjectName(e.target.value)}
            placeholder="과목 추가 (예: 국어, 수학, 물리)"
            maxLength={16}
            className="flex-1 h-[42px] px-3.5 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[13.5px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
          />
          <button
            type="submit"
            className="h-[42px] px-3.5 rounded-2xl bg-[#3182F6] text-white text-[13px] font-bold flex items-center gap-1 active:scale-95 transition-transform"
          >
            <Plus className="w-4 h-4" />
            <span>추가</span>
          </button>
        </form>

        {subjects.length === 0 ? (
          <div className="pt-1">
            <p className="text-[12px] text-[#8B95A1] mb-2">빠른 과목 추가</p>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_SUBJECTS.map((subj) => (
                <button
                  key={subj}
                  type="button"
                  onClick={() => addSubject(subj)}
                  className="px-3 py-1.5 rounded-full bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[12.5px] font-semibold text-[#4E5968] dark:text-[#C5CCD4] hover:bg-[#EBF3FE] hover:text-[#3182F6] transition-colors"
                >
                  + {subj}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {subjects.map((subj) => {
              const active = activeSubject?.id === subj.id;
              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => setSelectedId(subj.id)}
                  className={`shrink-0 h-[34px] px-3.5 rounded-full text-[13px] font-bold transition-all ${
                    active
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[#4E5968] dark:text-[#B0B8C1]'
                  }`}
                >
                  {subj.name}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Subject Calculator */}
      {activeSubject && stats && (
        <>
          {/* Summary Card */}
          <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[12px] font-semibold text-[#8B95A1]">
                  {activeSubject.name} 현재 확보 환산점수
                </p>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-[30px] font-extrabold text-[#191F28] dark:text-[#F2F4F6] tabular-nums leading-none">
                    {stats.earnedWeighted.toFixed(1)}
                  </span>
                  <span className="text-[14px] font-semibold text-[#8B95A1] tabular-nums">
                    / {stats.totalWeight}점
                  </span>
                  {stats.currentAverage !== null && (
                    <span
                      className={`ml-1 px-2 py-0.5 rounded-md text-[12px] font-extrabold ${
                        getGradeLetter(
                          stats.remainingWeight === 0 ? stats.earnedWeighted : stats.currentAverage
                        ).tone
                      }`}
                    >
                      {stats.remainingWeight === 0 ? '최종 ' : '현재 '}
                      {
                        getGradeLetter(
                          stats.remainingWeight === 0 ? stats.earnedWeighted : stats.currentAverage
                        ).letter
                      }
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => deleteSubject(activeSubject.id)}
                aria-label={`${activeSubject.name} 삭제`}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-[#B0B8C1] hover:text-[#F04452] hover:bg-[#FFF0F1] dark:hover:bg-[#3A1E21] transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            {/* Target Score & Needed Average */}
            <div className="p-3.5 rounded-2xl bg-[#F6F7F9] dark:bg-[#262629] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#4E5968] dark:text-[#C5CCD4]">
                  <Target className="w-3.5 h-3.5 text-[#3182F6]" />
                  목표 점수
                </span>
                <div className="flex items-center gap-1">
                  {[90, 80, 70].map((target) => (
                    <button
                      key={target}
                      type="button"
                      onClick={() =>
                        updateSubject(activeSubject.id, (s) => ({ ...s, targetScore: target }))
                      }
                      className={`px-2 py-0.5 rounded-lg text-[11.5px] font-bold tabular-nums transition-colors ${
                        activeSubject.targetScore === target
                          ? 'bg-[#3182F6] text-white'
                          : 'bg-white dark:bg-[#1E1E1E] text-[#6B7684] dark:text-[#98A2B3]'
                      }`}
                    >
                      {target}점({getGradeLetter(target).letter})
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-[13px] font-semibold text-[#191F28] dark:text-[#F2F4F6] leading-relaxed">
                {stats.totalWeight !== 100 ? (
                  <span className="text-[#D97706] dark:text-[#FFB340]">
                    반영 비율 합계가 {stats.totalWeight}%예요. 합계가 100%가 되도록 맞춰 주세요.
                  </span>
                ) : stats.remainingWeight === 0 ? (
                  stats.earnedWeighted >= activeSubject.targetScore ? (
                    <span className="text-[#059669] dark:text-[#34D399]">
                      목표 {activeSubject.targetScore}점을 달성했어요!
                    </span>
                  ) : (
                    <span className="text-[#6B7684] dark:text-[#98A2B3]">
                      최종 점수는 {stats.earnedWeighted}점이에요.
                    </span>
                  )
                ) : stats.neededAvg !== null && stats.neededAvg <= 0 ? (
                  <span className="text-[#059669] dark:text-[#34D399]">
                    이미 목표 {activeSubject.targetScore}점을 확보했어요!
                  </span>
                ) : stats.neededAvg !== null && stats.neededAvg > 100 ? (
                  <span className="text-[#F04452]">
                    남은 {stats.remainingWeight}%에서 만점을 받아도 최대 {stats.projectedIfFull}점이에요.
                  </span>
                ) : (
                  <>
                    남은 {stats.remainingWeight}% 평가에서 평균{' '}
                    <span className="text-[#3182F6] font-extrabold tabular-nums">
                      {stats.neededAvg}점
                    </span>{' '}
                    이상을 받으면 목표({activeSubject.targetScore}점) 달성!
                  </>
                )}
              </p>

              <div className="w-full h-2 rounded-full bg-[#E5E8EB] dark:bg-[#343438] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#3182F6] transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((stats.earnedWeighted / Math.max(1, activeSubject.targetScore)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
          </section>

          {/* Assessment Items Editor */}
          <section className="bg-white dark:bg-[#1E1E1E] rounded-3xl p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)] dark:shadow-none space-y-2.5">
            <div className="px-1 flex items-center justify-between">
              <span className="text-[13px] font-bold text-[#4E5968] dark:text-[#B0B8C1]">
                평가 항목 (비율 합계 {stats.totalWeight}%)
              </span>
              <button
                type="button"
                onClick={() =>
                  updateSubject(activeSubject.id, (s) => ({
                    ...s,
                    items: [
                      ...s.items,
                      {
                        id: `item-${Date.now()}`,
                        name: `수행평가 ${s.items.length + 1}`,
                        weight: 10,
                        score: null,
                        maxScore: 100,
                      },
                    ],
                  }))
                }
                className="text-[12.5px] font-bold text-[#3182F6] flex items-center gap-0.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>항목 추가</span>
              </button>
            </div>

            <div className="space-y-2">
              {activeSubject.items.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl bg-[#F6F7F9] dark:bg-[#262629] grid grid-cols-12 gap-2 items-center"
                >
                  <input
                    type="text"
                    value={item.name}
                    onChange={(e) =>
                      updateSubject(activeSubject.id, (s) => ({
                        ...s,
                        items: s.items.map((it) =>
                          it.id === item.id ? { ...it, name: e.target.value } : it
                        ),
                      }))
                    }
                    aria-label="평가 항목 이름"
                    className="col-span-4 h-[38px] px-2.5 rounded-xl bg-white dark:bg-[#1E1E1E] text-[13px] font-semibold text-[#191F28] dark:text-[#F2F4F6] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                  />
                  <div className="col-span-3 relative">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={item.weight}
                      onChange={(e) =>
                        updateSubject(activeSubject.id, (s) => ({
                          ...s,
                          items: s.items.map((it) =>
                            it.id === item.id
                              ? { ...it, weight: Math.max(0, Number(e.target.value) || 0) }
                              : it
                          ),
                        }))
                      }
                      aria-label="반영 비율"
                      className="w-full h-[38px] pl-2.5 pr-6 rounded-xl bg-white dark:bg-[#1E1E1E] text-[13px] font-bold text-[#191F28] dark:text-[#F2F4F6] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#8B95A1]">
                      %
                    </span>
                  </div>
                  <div className="col-span-4 relative">
                    <input
                      type="number"
                      min={0}
                      max={item.maxScore}
                      step="0.5"
                      value={item.score === null ? '' : item.score}
                      placeholder="미응시"
                      onChange={(e) => {
                        const raw = e.target.value;
                        const parsed = raw === '' ? null : Number(raw);
                        updateSubject(activeSubject.id, (s) => ({
                          ...s,
                          items: s.items.map((it) =>
                            it.id === item.id ? { ...it, score: parsed } : it
                          ),
                        }));
                      }}
                      aria-label="취득 점수"
                      className="w-full h-[38px] pl-2.5 pr-7 rounded-xl bg-white dark:bg-[#1E1E1E] text-[13px] font-bold text-[#3182F6] placeholder:text-[#8B95A1] placeholder:font-normal tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#8B95A1]">
                      점
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateSubject(activeSubject.id, (s) => ({
                        ...s,
                        items: s.items.filter((it) => it.id !== item.id),
                      }))
                    }
                    aria-label="항목 삭제"
                    className="col-span-1 flex items-center justify-center text-[#B0B8C1] hover:text-[#F04452]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
