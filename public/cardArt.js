// 카드 그림(앞면/뒷면)을 캔버스에 그리는 모듈 — 미리보기, 3D 텍스처, 확대 보기에서 함께 씀
export const FONT = 'Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
export const CARD_PX = { w: 512, h: 716 };

let fontPromise = null;
export function fontsReady() {
  if (!fontPromise) {
    fontPromise = Promise.all([
      document.fonts.load(`800 40px Pretendard`),
      document.fonts.load(`600 26px Pretendard`),
    ]).catch(() => {});
  }
  return fontPromise;
}

const imgCache = new Map();
export function loadImage(src) {
  if (imgCache.has(src)) return imgCache.get(src);
  const p = new Promise((res, rej) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
  imgCache.set(src, p);
  return p;
}

export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function wrapText(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width <= maxW) { line = test; continue; }
      if (line) out.push(line);
      if (ctx.measureText(word).width > maxW) {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width > maxW) { out.push(chunk); chunk = ch; } else chunk += ch;
        }
        line = chunk;
      } else line = word;
    }
    out.push(line);
  }
  return out;
}

function goldGradient(ctx) {
  const g = ctx.createLinearGradient(0, 0, 512, 716);
  g.addColorStop(0, '#fff0b8');
  g.addColorStop(0.35, '#d89a35');
  g.addColorStop(0.65, '#ffe39a');
  g.addColorStop(1, '#b8772a');
  return g;
}

/** 카드 앞면. card = {name, ability, img(주소) 또는 image(이미지 객체)} */
export async function renderCardCanvas(canvas, card) {
  await fontsReady();
  let im = card.image || null;
  if (!im && card.img) { try { im = await loadImage(card.img); } catch { im = null; } }
  const ctx = canvas.getContext('2d');
  const s = canvas.width / 512;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.clearRect(0, 0, 512, 716);

  // 금테
  rr(ctx, 0, 0, 512, 716, 34); ctx.fillStyle = goldGradient(ctx); ctx.fill();
  const bg = ctx.createLinearGradient(0, 0, 0, 716);
  bg.addColorStop(0, '#2c1656'); bg.addColorStop(1, '#100821');
  rr(ctx, 11, 11, 490, 694, 26); ctx.fillStyle = bg; ctx.fill();

  // 사진
  ctx.save();
  rr(ctx, 30, 30, 452, 392, 18); ctx.clip();
  if (im) {
    const r = Math.max(452 / im.width, 392 / im.height);
    const w = im.width * r, h = im.height * r;
    ctx.drawImage(im, 30 + (452 - w) / 2, 30 + (392 - h) / 2, w, h);
  } else {
    ctx.fillStyle = '#1d1238'; ctx.fillRect(30, 30, 452, 392);
    ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.font = `700 30px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('📷 사진을 올려 주세요', 256, 220);
  }
  const vg = ctx.createLinearGradient(0, 290, 0, 422);
  vg.addColorStop(0, 'rgba(16,8,33,0)'); vg.addColorStop(1, 'rgba(16,8,33,.75)');
  ctx.fillStyle = vg; ctx.fillRect(30, 290, 452, 132);
  ctx.restore();
  rr(ctx, 30, 30, 452, 392, 18); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,226,150,.9)'; ctx.stroke();

  // 진화형 리본 / 기믹 배지
  const badge = (x, text, bg) => {
    ctx.font = `900 20px ${FONT}`;
    const w = ctx.measureText(text).width + 26;
    rr(ctx, x === 'L' ? 40 : 472 - w, 40, w, 36, 18);
    ctx.fillStyle = bg; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, (x === 'L' ? 40 : 472 - w) + w / 2, 59);
  };
  if (card.evolveOnly) badge('L', '🧬 진화형', 'rgba(124,58,237,.92)');
  if (card.gimmicks?.length) badge('R', `⚡ 기믹 ${card.gimmicks.length}`, 'rgba(234,88,12,.92)');

  // 이름판
  const ng = ctx.createLinearGradient(40, 0, 472, 0);
  ng.addColorStop(0, '#ffcf5a'); ng.addColorStop(0.5, '#fff1b0'); ng.addColorStop(1, '#ff9f43');
  rr(ctx, 40, 396, 432, 72, 36); ctx.fillStyle = ng; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#7a4a10'; ctx.stroke();
  let size = 40;
  const name = String(card.name || '캐릭터 이름');
  do { ctx.font = `800 ${size}px ${FONT}`; size -= 2; } while (ctx.measureText(name).width > 396 && size > 18);
  ctx.fillStyle = '#2a1200'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(name, 256, 434);

  // 능력
  rr(ctx, 30, 484, 452, 204, 18);
  ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,226,150,.35)'; ctx.stroke();
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd66b'; ctx.font = `800 20px ${FONT}`;
  ctx.fillText('✦ 능력', 50, 516);
  const ability = String(card.ability || '능력을 적어 주세요');
  let fs = 26, lines, maxLines;
  for (;;) {
    ctx.font = `600 ${fs}px ${FONT}`;
    lines = wrapText(ctx, ability, 412);
    maxLines = Math.floor(150 / (fs * 1.32));
    if (lines.length <= maxLines || fs <= 18) break;
    fs -= 2;
  }
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last && ctx.measureText(last + '…').width > 412) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  ctx.fillStyle = '#f3ecff';
  lines.forEach((l, i) => ctx.fillText(l, 50, 550 + i * fs * 1.32));

  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.font = `700 12px ${FONT}`; ctx.textAlign = 'center';
  ctx.fillText('행복한 서버 갈드컵', 256, 702);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

/** 카드 뒷면 */
export function renderBackCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const s = canvas.width / 512;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  rr(ctx, 0, 0, 512, 716, 34); ctx.fillStyle = goldGradient(ctx); ctx.fill();
  const bg = ctx.createRadialGradient(256, 358, 40, 256, 358, 420);
  bg.addColorStop(0, '#5b2bb0'); bg.addColorStop(1, '#14082c');
  rr(ctx, 11, 11, 490, 694, 26); ctx.fillStyle = bg; ctx.fill();
  ctx.save(); rr(ctx, 11, 11, 490, 694, 26); ctx.clip();
  ctx.strokeStyle = 'rgba(255,214,107,.12)'; ctx.lineWidth = 2;
  for (let i = -716; i < 512 + 716; i += 28) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 716, 716); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(i + 716, 0); ctx.lineTo(i, 716); ctx.stroke();
  }
  ctx.restore();
  rr(ctx, 34, 34, 444, 648, 20); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,214,107,.7)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(256, 330, 120, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,8,44,.85)'; ctx.fill();
  ctx.lineWidth = 8; ctx.strokeStyle = '#ffd66b'; ctx.stroke();
  ctx.fillStyle = '#ffd66b'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `900 150px ${FONT}`; ctx.fillText('?', 256, 338);
  ctx.font = `900 54px ${FONT}`; ctx.fillText('갈드컵', 256, 520);
  ctx.font = `700 22px ${FONT}`; ctx.fillStyle = 'rgba(255,230,170,.75)';
  ctx.fillText('행복한 서버', 256, 476);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}
