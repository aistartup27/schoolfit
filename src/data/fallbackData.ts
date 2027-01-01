import {
  AcademicEvent,
  CustomDDay,
  MealInfo,
  NoticeItem,
  SchoolInfo,
  SchoolLevel,
  TimetableCell,
  TodoItem,
  WeeklyTimetable,
} from '../types/school';
import { getRelativeDateString, toDateString } from '../utils/dateUtils';

export const ALLERGY_MAP: Record<number, string> = {
  1: '난류',
  2: '우유',
  3: '메밀',
  4: '땅콩',
  5: '대두',
  6: '밀',
  7: '고등어',
  8: '게',
  9: '새우',
  10: '돼지고기',
  11: '복숭아',
  12: '토마토',
  13: '아황산류',
  14: '호두',
  15: '닭고기',
  16: '쇠고기',
  17: '오징어',
  18: '조개류',
  19: '잣',
};

export const NATIONWIDE_SCHOOLS: SchoolInfo[] = [
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7091375',
    schoolName: '서울대도초등학교',
    level: '초등학교',
    address: '서울특별시 강남구 선릉로 209',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7091434',
    schoolName: '서초중학교',
    level: '중학교',
    address: '서울특별시 서초구 반포대로13길 48',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7010059',
    schoolName: '경기고등학교',
    level: '고등학교',
    address: '서울특별시 강남구 영동대로 643',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7010117',
    schoolName: '서울고등학교',
    level: '고등학교',
    address: '서울특별시 서초구 효령로 197',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7091378',
    schoolName: '서울반포초등학교',
    level: '초등학교',
    address: '서울특별시 서초구 신반포로 23길 30',
    region: '서울',
  },
  {
    atptCode: 'B10',
    atptName: '서울특별시교육청',
    schoolCode: '7010536',
    schoolName: '숙명여자고등학교',
    level: '고등학교',
    address: '서울특별시 강남구 남부순환로 2807',
    region: '서울',
  },
  {
    atptCode: 'J10',
    atptName: '경기도교육청',
    schoolCode: '7530097',
    schoolName: '분당중앙고등학교',
    level: '고등학교',
    address: '경기도 성남시 분당구 정자로 75',
    region: '경기',
  },
  {
    atptCode: 'J10',
    atptName: '경기도교육청',
    schoolCode: '7530553',
    schoolName: '수내중학교',
    level: '중학교',
    address: '경기도 성남시 분당구 내정로 151',
    region: '경기',
  },
  {
    atptCode: 'J10',
    atptName: '경기도교육청',
    schoolCode: '7541022',
    schoolName: '광교초등학교',
    level: '초등학교',
    address: '경기도 수원시 영통구 센트럴파크로 34',
    region: '경기',
  },
  {
    atptCode: 'C10',
    atptName: '부산광역시교육청',
    schoolCode: '7150105',
    schoolName: '해운대고등학교',
    level: '고등학교',
    address: '부산광역시 해운대구 우동1로 57',
    region: '부산',
  },
  {
    atptCode: 'C10',
    atptName: '부산광역시교육청',
    schoolCode: '7171041',
    schoolName: '센텀중학교',
    level: '중학교',
    address: '부산광역시 해운대구 센텀중앙로 145',
    region: '부산',
  },
  {
    atptCode: 'E10',
    atptName: '인천광역시교육청',
    schoolCode: '7310293',
    schoolName: '인천송도고등학교',
    level: '고등학교',
    address: '인천광역시 연수구 능허대로 205',
    region: '인천',
  },
  {
    atptCode: 'E10',
    atptName: '인천광역시교육청',
    schoolCode: '7341128',
    schoolName: '인천채드윅송도초등학교',
    level: '초등학교',
    address: '인천광역시 연수구 아트센터대로 97',
    region: '인천',
  },
  {
    atptCode: 'D10',
    atptName: '대구광역시교육청',
    schoolCode: '7240060',
    schoolName: '경북대학교사범대학부설고등학교',
    level: '고등학교',
    address: '대구광역시 중구 달구벌대로 2178',
    region: '대구',
  },
  {
    atptCode: 'D10',
    atptName: '대구광역시교육청',
    schoolCode: '7271055',
    schoolName: '수성중학교',
    level: '중학교',
    address: '대구광역시 수성구 청수로 210',
    region: '대구',
  },
  {
    atptCode: 'G10',
    atptName: '대전광역시교육청',
    schoolCode: '7430048',
    schoolName: '대전둔산여자고등학교',
    level: '고등학교',
    address: '대전광역시 서구 둔산로 170',
    region: '대전',
  },
  {
    atptCode: 'F10',
    atptName: '광주광역시교육청',
    schoolCode: '7380088',
    schoolName: '광주상무중학교',
    level: '중학교',
    address: '광주광역시 서구 상무평화로 84',
    region: '광주',
  },
  {
    atptCode: 'T10',
    atptName: '제주특별자치도교육청',
    schoolCode: '9290066',
    schoolName: '제주제일고등학교',
    level: '고등학교',
    address: '제주특별자치도 제주시 진군남4길 1',
    region: '제주',
  },
];

interface MealTemplate {
  breakfast: { dishes: Array<[string, number[]]>; kcal: string };
  lunch: { dishes: Array<[string, number[]]>; kcal: string };
  dinner: { dishes: Array<[string, number[]]>; kcal: string };
}

const MEAL_TEMPLATES: MealTemplate[] = [
  {
    breakfast: {
      kcal: '612.4 Kcal',
      dishes: [
        ['친환경발아현미밥', []],
        ['소고기미역국', [5, 6, 16]],
        ['스크램블에그', [1, 2]],
        ['연근조림', [5, 6]],
        ['배추김치', [9]],
        ['저지방우유', [2]],
      ],
    },
    lunch: {
      kcal: '824.6 Kcal',
      dishes: [
        ['찰보리밥', []],
        ['차돌된장찌개', [5, 6, 16]],
        ['수제치즈돈까스', [1, 2, 5, 6, 10, 12]],
        ['양배추유자샐러드', [1, 5]],
        ['도토리묵무침', [5, 6]],
        ['배추김치', [9]],
        ['샤인머스켓', []],
      ],
    },
    dinner: {
      kcal: '758.2 Kcal',
      dishes: [
        ['흑미밥', []],
        ['닭곰탕', [15]],
        ['매콤제육볶음', [5, 6, 10]],
        ['상추쌈·쌈장', [5, 6]],
        ['콩나물무침', [5]],
        ['깍두기', [9]],
      ],
    },
  },
  {
    breakfast: {
      kcal: '594.0 Kcal',
      dishes: [
        ['전복야채죽', [18]],
        ['미니크루아상', [1, 2, 5, 6]],
        ['계절과일요거트', [2]],
        ['동치미', []],
      ],
    },
    lunch: {
      kcal: '798.5 Kcal',
      dishes: [
        ['강황쌀밥', []],
        ['어묵우동국', [1, 5, 6, 18]],
        ['안동찜닭', [5, 6, 15]],
        ['감자채볶음', []],
        ['오이부추무침', [5, 6]],
        ['배추김치', [9]],
        ['요구르트', [2]],
      ],
    },
    dinner: {
      kcal: '742.1 Kcal',
      dishes: [
        ['기장밥', []],
        ['순두부찌개', [1, 5, 9, 10, 18]],
        ['고등어카레구이', [2, 5, 6, 7]],
        ['계란말이', [1]],
        ['시금치나물', [5]],
        ['배추김치', [9]],
      ],
    },
  },
  {
    breakfast: {
      kcal: '608.3 Kcal',
      dishes: [
        ['흰쌀밥', []],
        ['황태콩나물국', [5]],
        ['불고기잡채', [5, 6, 16]],
        ['구운김', []],
        ['배추김치', [9]],
      ],
    },
    lunch: {
      kcal: '862.0 Kcal',
      dishes: [
        ['나물비빔밥·약고추장', [5, 6, 16]],
        ['계란후라이', [1]],
        ['맑은미소장국', [5, 6]],
        ['회오리감자', [5, 6]],
        ['백김치', []],
        ['제주감귤주스', []],
      ],
    },
    dinner: {
      kcal: '785.4 Kcal',
      dishes: [
        ['수수밥', []],
        ['부대찌개', [1, 2, 5, 6, 9, 10, 15, 16]],
        ['삼치간장조림', [5, 6]],
        ['브로콜리숙회', [5, 6]],
        ['깍두기', [9]],
      ],
    },
  },
  {
    breakfast: {
      kcal: '589.5 Kcal',
      dishes: [
        ['에그마요샌드위치', [1, 2, 5, 6]],
        ['양송이크림스프', [2, 5, 6]],
        ['방울토마토', [12]],
        ['바나나우유', [2]],
      ],
    },
    lunch: {
      kcal: '815.8 Kcal',
      dishes: [
        ['혼합잡곡밥', [5]],
        ['육개장', [5, 6, 16]],
        ['바삭탕수육', [1, 5, 6, 10]],
        ['청경채굴소스볶음', [5, 6, 18]],
        ['무생채', []],
        ['배추김치', [9]],
        ['미니사과', []],
      ],
    },
    dinner: {
      kcal: '734.9 Kcal',
      dishes: [
        ['차조밥', []],
        ['된장배춧국', [5, 6]],
        ['오리훈제부추볶음', [5, 6]],
        ['도라지오이무침', [5, 6]],
        ['배추김치', [9]],
      ],
    },
  },
  {
    breakfast: {
      kcal: '620.1 Kcal',
      dishes: [
        ['현미찹쌀밥', []],
        ['북엇국', [1, 5]],
        ['소시지야채볶음', [2, 5, 6, 10, 12]],
        ['멸치견과류볶음', [4, 5, 6, 14]],
        ['배추김치', [9]],
      ],
    },
    lunch: {
      kcal: '849.2 Kcal',
      dishes: [
        ['새우볶음밥', [1, 5, 6, 9]],
        ['짜장소스', [5, 6, 10]],
        ['유린기', [1, 5, 6, 15]],
        ['단무지무침', []],
        ['배추김치', [9]],
        ['초코칩쿠키', [1, 2, 5, 6]],
      ],
    },
    dinner: {
      kcal: '771.0 Kcal',
      dishes: [
        ['귀리밥', []],
        ['감자옹심이국', [5, 6]],
        ['간장돼지불고기', [5, 6, 10]],
        ['숙주나물', []],
        ['총각김치', [9]],
      ],
    },
  },
];

export function getFallbackMeals(school: SchoolInfo, date: Date): MealInfo[] {
  const day = date.getDay();
  if (day === 0 || day === 6) {
    return [];
  }
  const dateStr = toDateString(date);
  const seed = (date.getDate() + date.getMonth() * 3 + school.schoolName.length) % MEAL_TEMPLATES.length;
  const tpl = MEAL_TEMPLATES[seed];

  const toMeal = (
    mealType: '조식' | '중식' | '석식',
    mealCode: '1' | '2' | '3',
    block: { dishes: Array<[string, number[]]>; kcal: string }
  ): MealInfo => ({
    date: dateStr,
    mealType,
    mealCode,
    calories: block.kcal,
    nutrition: '탄수화물 108g · 단백질 34g · 지방 22g',
    origin: '쌀(국내산) · 배추김치(국내산) · 돼지고기(국내산) · 닭고기(국내산)',
    dishes: block.dishes.map(([name, allergyCodes]) => ({ name, allergyCodes })),
  });

  // 초등학교·중학교는 중식 중심, 고등학교는 조식/중식/석식 모두 제공
  if (school.level === '고등학교') {
    return [
      toMeal('조식', '1', tpl.breakfast),
      toMeal('중식', '2', tpl.lunch),
      toMeal('석식', '3', tpl.dinner),
    ];
  }
  return [toMeal('중식', '2', tpl.lunch)];
}

const HIGH_SUBJECTS = [
  ['문학', '수학Ⅰ', '영어독해', '물리학Ⅰ', '한국사', '체육', '창체'],
  ['수학Ⅰ', '화학Ⅰ', '영어Ⅰ', '문학', '사회문화', '정보', '자율'],
  ['영어Ⅰ', '지구과학', '수학Ⅰ', '생활과윤리', '음악', '문학', '진로'],
  ['한국사', '문학', '물리학Ⅰ', '수학Ⅰ', '영어독해', '미술', '동아리'],
  ['화학Ⅰ', '영어Ⅰ', '체육', '수학Ⅰ', '문학', '사회문화'],
];

const MIDDLE_SUBJECTS = [
  ['국어', '수학', '영어', '과학', '사회', '체육'],
  ['수학', '영어', '역사', '국어', '도덕', '기술가정', '자유학기'],
  ['과학', '국어', '수학', '음악', '영어', '정보'],
  ['영어', '사회', '과학', '수학', '미술', '국어', '동아리'],
  ['국어', '체육', '수학', '영어', '역사', '진로'],
];

const ELEM_SUBJECTS = [
  ['국어', '수학', '사회', '과학', '체육'],
  ['수학', '영어', '국어', '미술', '미술', '창체'],
  ['국어', '사회', '수학', '음악', '실과'],
  ['과학', '과학', '영어', '국어', '도덕', '체육'],
  ['수학', '국어', '사회', '창체', '자율'],
];

export function getFallbackTimetable(
  level: SchoolLevel,
  grade: number,
  classNum: number
): WeeklyTimetable {
  const base =
    level === '고등학교'
      ? HIGH_SUBJECTS
      : level === '중학교'
        ? MIDDLE_SUBJECTS
        : ELEM_SUBJECTS;

  const shift = (grade + classNum) % 5;
  const days: Record<number, TimetableCell[]> = {};
  let maxPeriod = 0;

  for (let dayIdx = 0; dayIdx < 5; dayIdx++) {
    const sourceDay = base[(dayIdx + shift) % base.length];
    maxPeriod = Math.max(maxPeriod, sourceDay.length);
    days[dayIdx + 1] = sourceDay.map((subject, pIdx) => ({
      period: pIdx + 1,
      subject,
      room:
        subject === '체육'
          ? '운동장·체육관'
          : subject === '음악'
            ? '음악실'
            : subject === '미술'
              ? '미술실'
              : subject.includes('과학') || subject.includes('물리') || subject.includes('화학')
                ? '과학실'
                : subject === '정보'
                  ? '컴퓨터실'
                  : `${grade}-${classNum} 교실`,
    }));
  }

  return {
    days,
    maxPeriod,
    source: 'sample',
  };
}

export function getFallbackAcademicEvents(year: number, month: number): AcademicEvent[] {
  const mm = String(month).padStart(2, '0');
  const y = String(year);
  const events: Array<Omit<AcademicEvent, 'id' | 'date'> & { day: number }> = [
    { day: 3, title: '학급 임원 회의 및 자율활동', category: '학사', description: '전 학년 학급 회의 진행' },
    { day: 6, title: '학부모 집중 상담 주간 시작', category: '행사', description: '담임교사 사전 예약제 운영 (15:30~19:00)' },
    { day: 10, title: '전국연합학력평가 / 단원평가', category: '시험', grades: [1, 2, 3], description: 'OMR 카드 작성용 컴퓨터용 사인펜 지참' },
    { day: 14, title: '현장체험학습 및 진로탐색의 날', category: '행사', description: '학급별 지정 장소 집합, 편한 복장 착용' },
    { day: 18, title: '개교기념일 (재량휴업일)', category: '휴업', description: '전교생 등교하지 않음' },
    { day: 21, title: '정기고사 시험 범위 공지', category: '학사', description: '과목별 출제 범위 및 수행평가 반영 비율 안내' },
    { day: 24, title: '교내 동아리 발표회', category: '행사', description: '오후 5~7교시 강당 및 각 교실 부스 운영' },
    { day: 27, title: '정기고사(지필평가) 1일차', category: '시험', description: '오전 고사 후 점심 식사 및 하교' },
    { day: 28, title: '정기고사(지필평가) 2일차', category: '시험', description: '신분증(학생증) 및 필기구 지참 필수' },
  ];

  const daysInMonth = new Date(year, month, 0).getDate();

  return events
    .filter((e) => e.day <= daysInMonth)
    .map((e, idx) => ({
      id: `evt-${y}-${mm}-${idx}`,
      date: `${y}-${mm}-${String(e.day).padStart(2, '0')}`,
      title: e.title,
      category: e.category,
      grades: e.grades,
      description: e.description,
    }));
}

export function getFallbackNotices(schoolName: string): NoticeItem[] {
  return [
    {
      id: 'notice-1',
      type: '가정통신문',
      title: '정기고사(기말고사) 시험 시간표 및 유의사항 안내',
      isImportant: true,
      requiresSubmission: false,
      summary: '고사 당일 08:20 입실 완료, 학생증 및 컴퓨터용 사인펜 지참 필수',
      content: `${schoolName} 학부모님 및 학생 여러분 안녕하십니까.\n\n이번 학기 정기고사(지필평가) 일정을 아래와 같이 안내드립니다.\n\n1. 시험 기간: 다가오는 월요일 ~ 수요일 (3일간)\n2. 입실 시간: 매일 오전 08시 20분까지 지정 고사실 착석\n3. 필수 준비물: 학생증, 컴퓨터용 수성 사인펜, 수정테이프\n4. 부정행위 예방 안내: 시험 시작 전 휴대전화, 스마트워치 등 모든 전자기기는 전원을 꺼서 감독관에게 제출해야 합니다.\n\n가정에서도 자녀가 충분한 휴식과 규칙적인 생활로 최선의 컨디션을 유지할 수 있도록 지도 부탁드립니다.`,
      date: getRelativeDateString(-1),
      author: '교무기획부',
      target: '전학년',
    },
    {
      id: 'notice-2',
      type: '가정통신문',
      title: '2026학년도 현장체험학습 참가 신청서 제출 안내',
      isImportant: true,
      requiresSubmission: true,
      deadline: getRelativeDateString(2),
      summary: '이번 주 금요일까지 담임선생님께 학부모 서명 신청서 및 알레르기 조사서 제출',
      content: `학생들의 진로 탐색과 공동체 의식 함양을 위한 학년별 현장체험학습을 실시합니다.\n\n1. 일시: 다음 달 둘째 주 금요일 08:30 ~ 16:30\n2. 참가비 및 정산: 스쿨뱅킹 자동 이체 예정 (세부 내역은 확정 후 별도 안내)\n3. 제출 서류: 참가 동의서 및 식품 알레르기·상비약 조사서\n4. 제출 기한: ${getRelativeDateString(2)} 오후 4시까지 담임교사 제출\n\n기한 내 미제출 시 단체 보험 및 버스 배정에 차질이 생길 수 있으니 꼭 기한을 지켜주시기 바랍니다.`,
      date: getRelativeDateString(-2),
      author: '체험학습추진위원회',
      target: '전학년',
    },
    {
      id: 'notice-3',
      type: '공지사항',
      title: '동복 착용 기간 전환 및 교복·생활복 착용 규정 안내',
      isImportant: true,
      requiresSubmission: false,
      summary: '다음 주 월요일부터 동복 혼용 기간 종료, 정식 동복 및 규정 외투 착용 권장',
      content: `일교차가 커짐에 따라 학생들의 건강 관리를 위해 교복 착용 기간 전환을 안내드립니다.\n\n1. 전환 일자: 다음 주 월요일부터\n2. 착용 규정: 정식 동복(자켓, 조끼, 가디건) 착용을 원칙으로 하며, 기온이 10도 이하로 내려가는 날에는 단정한 외투 덧입기를 허용합니다.\n3. 생활복 안내: 실내 수업 시 학교 지정 동복용 생활복(후드집업 포함) 착용이 가능합니다.\n\n분실 방지를 위해 교복 안쪽에 반드시 학번과 이름을 기재해 주세요.`,
      date: getRelativeDateString(-2),
      author: '생활안전부',
      target: '전학년',
    },
    {
      id: 'notice-4',
      type: '가정통신문',
      title: '학부모 집중 상담 주간 운영 및 사전 예약 신청서',
      isImportant: false,
      requiresSubmission: true,
      deadline: getRelativeDateString(5),
      summary: '대면·유선 상담 중 선택 가능, 희망 시간대 1·2지망 회신 요청',
      content: `학교와 가정 간의 원활한 소통을 통해 학생의 학업과 진로, 교우 관계를 함께 살피고자 학부모 집중 상담 주간을 운영합니다.\n\n1. 상담 기간: 다음 주 월요일 ~ 금요일 (15:30 ~ 19:00)\n2. 상담 방식: 교실 방문 대면 상담 또는 전화 상담 중 선택\n3. 예약 방법: 아래 신청란에 1·2지망 시간을 기재하여 학생 편으로 제출\n\n확정된 상담 일정은 담임교사가 문자로 개별 안내해 드립니다.`,
      date: getRelativeDateString(-3),
      author: '진로상담부',
      target: '전학년 학부모',
    },
    {
      id: 'notice-5',
      type: '가정통신문',
      title: '학교급식 식품 알레르기 유발 식품 표시 및 대체식 안내',
      isImportant: false,
      requiresSubmission: false,
      summary: '알레르기 진단서 제출 시 맞춤형 대체식 및 개별 식단표 제공',
      content: `안전하고 건강한 학교급식 운영을 위해 식품 알레르기 유발 식품(18종)을 매월 식단표에 표기하고 있습니다.\n\n특정 식품에 심한 알레르기 반응이 있는 학생은 의사 소견서 또는 진단서를 영양교사에게 제출해 주시면 대체식 제공 및 배식 시 별도 안내를 지원해 드립니다.\n\n스쿨핏 급식 탭의 '내 알레르기 설정' 기능을 함께 활용하시면 매일 식단에서 주의 식품을 빠르게 확인하실 수 있습니다.`,
      date: getRelativeDateString(-4),
      author: '급식실(영양교사)',
      target: '전학년',
    },
    {
      id: 'notice-6',
      type: '공지사항',
      title: '방과후학교 신규 분기 수강 신청 접수 안내',
      isImportant: false,
      requiresSubmission: true,
      deadline: getRelativeDateString(7),
      summary: '코딩, 논술, 심화수학, 배드민턴 등 16개 강좌 선착순 온라인 접수',
      content: `학생들의 특기 적성 계발과 교과 보충을 위한 신규 분기 방과후학교 수강 신청을 안내합니다.\n\n1. 개설 강좌: 파이썬 코딩, 창의 수학, 영어 회화, 미술 포트폴리오, 배드민턴 외 11개 강좌\n2. 신청 기간: 이번 주 수요일 18:00 ~ 다음 주 수요일 22:00\n3. 수강료 감면 대상자는 증빙서류를 방과후학교 담당실로 제출해 주세요.`,
      date: getRelativeDateString(-5),
      author: '방과후교육부',
      target: '희망 학생',
    },
    {
      id: 'notice-7',
      type: '가정통신문',
      title: '학생 건강검진 및 구강검진 지정 병원 안내',
      isImportant: false,
      requiresSubmission: false,
      summary: '해당 학년 학생은 기한 내 지정 의료기관 방문 검진 필수 (비용 학교 부담)',
      content: `학교건강검사규칙에 따라 정기 학생 건강검진 및 구강검진을 실시합니다.\n\n1. 검진 장소: 학교 지정 인근 협약 병원 및 치과\n2. 준비물: 문진표(사전 작성), 학생증 또는 주민등록등본\n3. 검진 비용은 학교에서 일괄 정산하므로 보호자 본인 부담금은 없습니다.`,
      date: getRelativeDateString(-6),
      author: '보건실',
      target: '검진 대상 학년',
    },
    {
      id: 'notice-8',
      type: '공지사항',
      title: '학교 도서관 신간 희망 도서 신청 및 독서 마라톤 행사',
      isImportant: false,
      requiresSubmission: false,
      summary: '1인당 월 3권까지 희망 도서 신청 가능, 독서 마라톤 완주자 학교장상 수여',
      content: `도서관에 비치되었으면 하는 신간 도서를 신청받습니다.\n\n- 신청 방법: 도서관 데스크 신청서 작성 또는 학교 홈페이지 도서관 게시판\n- 독서 마라톤: 학기 내 읽은 책의 쪽수를 기록하여 목표 구간 달성 시 소정의 기념품과 생활기록부 독서 활동 기록을 지원합니다.`,
      date: getRelativeDateString(-7),
      author: '도서관(사서교사)',
      target: '전학년',
    },
    {
      id: 'notice-9',
      type: '공지사항',
      title: '고농도 미세먼지 대응 및 야외 체육수업 전환 기준 안내',
      isImportant: false,
      requiresSubmission: false,
      summary: '미세먼지 나쁨 이상 시 야외 수업 실내 전환, 민감군 학생 보건용 마스크 비치',
      content: `학생들의 호흡기 건강 보호를 위해 미세먼지 예보 단계별 학사 운영 기준을 안내합니다.\n\n- 나쁨(PM2.5 36㎍/㎥ 이상): 야외 체육활동 자제 및 체육관·교실 수업 전환\n- 매우 나쁨: 등하교 시 KF80 이상 마스크 착용 권장, 각 교실 공기청정기 상시 가동`,
      date: getRelativeDateString(-9),
      author: '보건환경부',
      target: '전학년',
    },
    {
      id: 'notice-10',
      type: '가정통신문',
      title: '학교폭력 예방 및 건전한 디지털 시민교육 가정 연계 안내',
      isImportant: false,
      requiresSubmission: false,
      summary: 'SNS·메신저 언어 예절 및 사이버 폭력 예방 수칙 가정 내 대화 가이드',
      content: `존중과 배려가 살아있는 안전한 학교 문화를 만들기 위해 디지털 시민교육 자료를 안내드립니다.\n\n스마트폰 사용 시 타인의 사진 무단 공유 금지, 단체 대화방 따돌림 예방, 출처 불명의 링크 클릭 주의 등 가정에서도 자녀와 함께 올바른 온라인 소통 습관을 점검해 주시기 바랍니다.`,
      date: getRelativeDateString(-10),
      author: '학생생활인권부',
      target: '전학년 학부모',
    },
    {
      id: 'notice-11',
      type: '공지사항',
      title: '교내 동아리 발표회 및 체험 부스 운영 계획서 제출 안내',
      isImportant: false,
      requiresSubmission: true,
      deadline: getRelativeDateString(11),
      summary: '동아리별 부스 운영 계획서 및 필요 물품 목록 제출',
      content: `한 학기 동안 갈고닦은 동아리 활동 성과를 공유하는 교내 동아리 발표회를 개최합니다.\n\n부스 운영을 희망하는 창체·자율 동아리는 대표 학생이 운영 계획서를 작성해 학생자치실로 제출해 주세요.`,
      date: getRelativeDateString(-8),
      author: '창의체험부',
      target: '전 동아리',
    },
    {
      id: 'notice-12',
      type: '공지사항',
      title: '자기주도학습실(열람실) 야간 운영 시간 안내',
      isImportant: false,
      requiresSubmission: false,
      summary: '평일 17:00~21:00 운영, 정기고사 기간 주말 특별 개방 예정',
      content: `시험 대비 집중 학습을 원하는 학생들을 위해 학교 도서관 및 자기주도학습실을 확대 운영합니다.\n\n안전한 귀가를 위해 21시 퇴실 시 보호자 안심 귀가 알림을 발송하오니 신청서에 보호자 연락처를 정확히 기입해 주세요.`,
      date: getRelativeDateString(-14),
      author: '학력향상부',
      target: '희망 학생',
    },
  ];
}

export function getDefaultCustomDDays(): CustomDDay[] {
  return [];
}

export function getDefaultTodos(): TodoItem[] {
  return [];
}
