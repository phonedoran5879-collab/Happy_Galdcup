// 카드 기믹(조건 → 효과) 설명과 편집기
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const WHEN = {
  appear: '등장하면',
  final_round: '3라운드에 등장하면',
  vs_card: '특정 카드와 맞붙으면',
  lose: '라운드에서 지면',
  win: '라운드에서 이기면',
  lose_zero: '0표로 지면',
  win_all: '만장일치로 이기면',
};
export const APPEAR_WHEN = ['appear', 'final_round', 'vs_card'];
export const FX_APPEAR = {
  evolve: '즉시 진화 →',
  vote_plus: '이번 라운드 득표 +1',
  vote_minus: '상대 득표 -1',
  hide: '상대 발표자에게 내 능력 숨기기',
  swap: '상대 카드를 무작위로 바꾸기',
  shield: '이번 라운드에서 지면 무승부로',
};
export const FX_RESULT = {
  evolve: '다음 라운드에 진화 →',
  stay: '다음 라운드에도 이 카드 유지',
  bonus: '누적 점수 +1표',
};

export function describe(g) {
  const when = g.when === 'vs_card' ? `[${g.condName || '다른 카드'}]와 맞붙으면` : WHEN[g.when] || g.when;
  const fx = (APPEAR_WHEN.includes(g.when) ? FX_APPEAR : FX_RESULT)[g.effect] || g.effect;
  const tail = g.effect === 'evolve' ? ` [${g.targetName || '사라진 카드'}]` : '';
  return `${when} → ${fx.replace(' →', '')}${tail}`;
}

export function describeAll(card) {
  const out = [];
  if (card.evolveOnly) out.push('🧬 진화 전용 카드 (무작위로 뽑히지 않고 진화로만 등장)');
  (card.gimmicks || []).forEach(g => out.push('⚡ ' + describe(g)));
  return out;
}

/** 편집기. cards() = 지금 덱에 있는 카드 목록, 반환값.get() = {gimmicks, evolveOnly} */
export function gimmickEditor(root, cards, init = [], evolveOnly = false, toast = alert) {
  root.innerHTML = `
    <div class="gm-title">⚡ 기믹 <small>(선택 · 최대 3개)</small></div>
    <div class="gm-rows"></div>
    <button type="button" class="mini gm-add">+ 기믹 추가</button>
    <label class="check gm-evo"><input type="checkbox"> 🧬 진화 전용 카드 (무작위로 안 뽑히고 진화로만 등장)</label>
    <p class="hint gm-tip">진화형 카드를 먼저 만들어 덱에 넣어 두면 '진화 →' 대상으로 고를 수 있어요.</p>`;
  const rows = root.querySelector('.gm-rows');
  const evo = root.querySelector('.gm-evo input');
  evo.checked = !!evolveOnly;
  const cardOpts = sel => {
    const list = cards();
    return list.length ? list.map(c => `<option value="${esc(c.uid)}"${c.uid === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')
      : '<option value="">(덱에 카드가 없어요)</option>';
  };
  function addRow(g = { when: 'lose', effect: 'evolve' }) {
    if (rows.children.length >= 3) return toast('기믹은 최대 3개까지예요');
    const d = document.createElement('div');
    d.className = 'gm-row';
    d.innerHTML = `
      <select class="w">${Object.entries(WHEN).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <select class="c">${cardOpts(g.cond)}</select>
      <select class="e"></select>
      <select class="t">${cardOpts(g.target)}</select>
      <button type="button" class="mini gm-del" title="삭제">✕</button>`;
    rows.appendChild(d);
    const w = d.querySelector('.w'), e = d.querySelector('.e');
    w.value = g.when;
    let want = g.effect;
    const refresh = () => {
      const fx = APPEAR_WHEN.includes(w.value) ? FX_APPEAR : FX_RESULT;
      e.innerHTML = Object.entries(fx).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
      e.value = fx[want] ? want : Object.keys(fx)[0];
      want = e.value;
      d.querySelector('.c').classList.toggle('hidden', w.value !== 'vs_card');
      d.querySelector('.t').classList.toggle('hidden', e.value !== 'evolve');
    };
    w.onchange = refresh;
    e.onchange = () => { want = e.value; refresh(); };
    refresh();
    d.querySelector('.gm-del').onclick = () => d.remove();
  }
  init.forEach(g => addRow(g));
  root.querySelector('.gm-add').onclick = () => addRow();
  return {
    get() {
      const gimmicks = [...rows.children].map(d => {
        const g = { when: d.querySelector('.w').value, effect: d.querySelector('.e').value };
        if (g.when === 'vs_card') g.cond = d.querySelector('.c').value;
        if (g.effect === 'evolve') g.target = d.querySelector('.t').value;
        return g;
      }).filter(g => (g.when !== 'vs_card' || g.cond) && (g.effect !== 'evolve' || g.target));
      return { gimmicks, evolveOnly: evo.checked };
    },
    reset() { rows.innerHTML = ''; evo.checked = false; },
  };
}
