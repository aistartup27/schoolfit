import { MealInfo, UserProfile, WeeklyTimetable } from '../types/school';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function shareOrDownloadCanvas(canvas: HTMLCanvasElement, filename: string, title: string): Promise<'shared' | 'downloaded'> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('CANVAS_BLOB_FAILED'));
        return;
      }
      const file = new File([blob], filename, { type: 'image/png' });
      try {
        if (
          typeof navigator !== 'undefined' &&
          typeof navigator.share === 'function' &&
          typeof navigator.canShare === 'function' &&
          navigator.canShare({ files: [file] })
        ) {
          await navigator.share({ title, files: [file] });
          resolve('shared');
          return;
        }
      } catch {
        // User cancelled or share unsupported — fall through to direct download
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      resolve('downloaded');
    }, 'image/png');
  });
}

export async function exportMealShareCard(
  schoolName: string,
  dateLabel: string,
  meal: MealInfo,
  favoriteFoods: string[] = []
): Promise<'shared' | 'downloaded'> {
  const width = 900;
  const rowHeight = 58;
  const height = Math.max(760, 340 + meal.dishes.length * rowHeight + 100);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('NO_2D_CONTEXT');

  // Background
  ctx.fillStyle = '#F2F4F6';
  ctx.fillRect(0, 0, width, height);

  // Main white card
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, 48, 48, width - 96, height - 96, 40);
  ctx.fill();
  ctx.restore();

  // Brand badge
  ctx.fillStyle = '#EBF3FE';
  drawRoundedRect(ctx, 92, 92, 170, 44, 22);
  ctx.fill();
  ctx.fillStyle = '#3182F6';
  ctx.font = '700 22px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText(`스쿨데이 · ${meal.mealType}`, 114, 122);

  // Calories right
  ctx.fillStyle = '#6B7684';
  ctx.font = '600 22px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(meal.calories || '', width - 92, 122);
  ctx.textAlign = 'left';

  // School & date
  ctx.fillStyle = '#191F28';
  ctx.font = '800 40px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText(schoolName, 92, 198);

  ctx.fillStyle = '#6B7684';
  ctx.font = '600 25px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText(`${dateLabel} 식단`, 92, 240);

  // Divider
  ctx.fillStyle = '#F2F4F6';
  ctx.fillRect(92, 272, width - 184, 2);

  // Dishes
  const lowerFavs = favoriteFoods.map((f) => f.trim().toLowerCase()).filter(Boolean);
  let y = 330;
  for (const dish of meal.dishes) {
    const isFav = lowerFavs.some((kw) => dish.name.toLowerCase().includes(kw));
    if (isFav) {
      ctx.fillStyle = '#FFF5E5';
      drawRoundedRect(ctx, 84, y - 34, width - 168, 48, 16);
      ctx.fill();
      ctx.fillStyle = '#D97706';
      ctx.font = '700 28px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
      ctx.fillText(`♥ ${dish.name}`, 104, y);
    } else {
      ctx.fillStyle = '#191F28';
      ctx.font = '600 28px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
      ctx.fillText(dish.name, 100, y);
    }
    y += rowHeight;
  }

  // Footer
  ctx.fillStyle = '#8B95A1';
  ctx.font = '600 20px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText('SchoolDay · 우리 학교 올인원 정보', 92, height - 86);

  return shareOrDownloadCanvas(
    canvas,
    `schoolday-meal-${meal.date}.png`,
    `${schoolName} ${dateLabel} ${meal.mealType}`
  );
}

export async function exportTimetableShareCard(
  profile: UserProfile,
  timetable: WeeklyTimetable
): Promise<'shared' | 'downloaded'> {
  const maxPeriod = Math.max(timetable.maxPeriod || 6, 5);
  const width = 1080;
  const headerH = 220;
  const colHeaderH = 64;
  const rowH = 92;
  const height = headerH + colHeaderH + maxPeriod * rowH + 120;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('NO_2D_CONTEXT');

  ctx.fillStyle = '#F2F4F6';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, 40, 40, width - 80, height - 80, 40);
  ctx.fill();
  ctx.restore();

  // Header
  ctx.fillStyle = '#EBF3FE';
  drawRoundedRect(ctx, 80, 82, 190, 42, 21);
  ctx.fill();
  ctx.fillStyle = '#3182F6';
  ctx.font = '700 21px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText('스쿨데이 · 시간표', 102, 110);

  ctx.fillStyle = '#191F28';
  ctx.font = '800 38px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText(
    `${profile.school.schoolName} ${profile.grade}학년 ${profile.classNum}반`,
    80,
    176
  );

  // Grid
  const gridX = 80;
  const gridW = width - 160;
  const periodColW = 72;
  const gap = 12;
  const dayColW = (gridW - periodColW - gap * 5) / 5;
  const days = ['월', '화', '수', '목', '금'];

  // Day headers
  const startY = headerH;
  ctx.fillStyle = '#8B95A1';
  ctx.font = '700 22px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('교시', gridX + periodColW / 2, startY + 38);

  days.forEach((d, idx) => {
    const x = gridX + periodColW + gap + idx * (dayColW + gap);
    ctx.fillStyle = '#F2F4F6';
    drawRoundedRect(ctx, x, startY, dayColW, 48, 14);
    ctx.fill();
    ctx.fillStyle = '#333D4B';
    ctx.font = '700 24px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillText(d, x + dayColW / 2, startY + 33);
  });

  // Rows
  for (let p = 1; p <= maxPeriod; p++) {
    const y = startY + colHeaderH + (p - 1) * rowH;
    ctx.fillStyle = '#8B95A1';
    ctx.font = '700 24px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillText(String(p), gridX + periodColW / 2, y + 48);

    for (let dayIdx = 1; dayIdx <= 5; dayIdx++) {
      const x = gridX + periodColW + gap + (dayIdx - 1) * (dayColW + gap);
      const cell = timetable.days[dayIdx]?.find((c) => c.period === p);
      if (!cell) {
        ctx.fillStyle = '#F9FAFB';
        drawRoundedRect(ctx, x, y, dayColW, rowH - 12, 16);
        ctx.fill();
        continue;
      }

      ctx.fillStyle = cell.isCustom ? '#EBF3FE' : '#F2F4F6';
      drawRoundedRect(ctx, x, y, dayColW, rowH - 12, 16);
      ctx.fill();

      ctx.fillStyle = cell.isCustom ? '#1B64DA' : '#191F28';
      ctx.font = '700 23px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
      const label = cell.subject.length > 7 ? `${cell.subject.slice(0, 6)}…` : cell.subject;
      ctx.fillText(label, x + dayColW / 2, y + (cell.room ? 38 : 48));

      if (cell.room && cell.isCustom) {
        ctx.fillStyle = '#6B7684';
        ctx.font = '500 16px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
        const roomLabel = cell.room.length > 10 ? `${cell.room.slice(0, 9)}…` : cell.room;
        ctx.fillText(roomLabel, x + dayColW / 2, y + 63);
      }
    }
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#8B95A1';
  ctx.font = '600 20px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.fillText('SchoolDay · 우리 학교 올인원 정보', 80, height - 74);

  return shareOrDownloadCanvas(
    canvas,
    `schoolday-timetable-${profile.grade}-${profile.classNum}.png`,
    `${profile.school.schoolName} ${profile.grade}학년 ${profile.classNum}반 시간표`
  );
}
