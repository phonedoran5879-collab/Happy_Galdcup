import { Stage } from './scene.js';
import { renderCardCanvas, fontsReady } from './cardArt.js';
import * as store from './store.js';
import { Music } from './music.js';
import { gimmickEditor, describeAll } from './gimmicks.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const show = (sel, on) => $(sel).classList.toggle('hidden', !on);

fontsReady();
const stage = new Stage($('#three'));
stage.sign.visible = false;   // 첫 화면에서는 HTML 로고만

/* 배경음악: 첫 터치 때 켜짐 (브라우저 자동재생 정책) */
const music = new Music();
const MUSIC_ICON = ['🔇', '🔈', '🔊'];
$('#btnMusic').textContent = MUSIC_ICON[music.level];
addEventListener('pointerdown', () => music.unlock(), { capture: true });
addEventListener('keydown', () => music.unlock(), { capture: true });
$('#btnMusic').onclick = () => { music.unlock(); $('#musicPanel').classList.toggle('hidden'); renderMusicPanel(); };
$$('.mp-levels [data-lv]').forEach(b => b.onclick = () => {
  music.unlock();
  const lv = music.setLevel(+b.dataset.lv);
  $('#btnMusic').textContent = MUSIC_ICON[lv];
  renderMusicPanel();
});
let token = null, localMusic = null;   // localMusic = {url, name} 내 폰에서만
function applyMusic() { music.setExternal(localMusic?.url || S?.music?.url || null); }
function renderMusicPanel() {
  $$('.mp-levels [data-lv]').forEach(b => b.classList.toggle('on', +b.dataset.lv === music.level));
  const now = localMusic ? `📱 내 음악: ${localMusic.name}` : S?.music ? `🎵 방 BGM: ${S.music.name}` : '🎹 기본 BGM (장면마다 바뀌는 곡)';
  $('#musicNow').textContent = '지금: ' + now;
  const isHost = S && S.hostId === me;
  show('#musicHost', !!isHost);
  $('#musicHostNote').textContent = !S ? '방에 들어가면 방장이 모두에게 mp3를 틀 수 있어요'
    : isHost ? '' : '방 BGM은 방장만 바꿀 수 있어요';
  show('#roomMp3Clear', !!S?.music);
  show('#myMp3Clear', !!localMusic);
}
$('#roomMp3').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !S) return;
  if (f.size > 15 * 1024 * 1024) return toast('파일이 너무 커요 (최대 15MB)');
  toast('mp3 올리는 중…');
  try {
    const res = await fetch(`/api/music/${S.code}`, { method: 'POST', body: f,
      headers: { 'x-token': token, 'x-name': encodeURIComponent(f.name), 'content-type': 'application/octet-stream' } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return toast(j.msg || '올리지 못했어요');
    toast('방 BGM으로 설정했어요!');
  } catch { toast('올리지 못했어요. 다시 시도해 주세요'); }
};
$('#roomMp3Clear').onclick = async () => {
  if (!S) return;
  await fetch(`/api/music/${S.code}`, { method: 'DELETE', headers: { 'x-token': token } }).catch(() => {});
};
$('#myMp3').onchange = e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (localMusic) URL.revokeObjectURL(localMusic.url);
  localMusic = { url: URL.createObjectURL(f), name: f.name.replace(/\.[^.]+$/, '') };
  music.unlock(); applyMusic(); renderMusicPanel();
  toast('내 폰에서만 이 음악이 나와요');
};
$('#myMp3Clear').onclick = () => {
  if (localMusic) URL.revokeObjectURL(localMusic.url);
  localMusic = null; applyMusic(); renderMusicPanel();
};
const MUSIC_MODE = { lobby: 'lobby', match_intro: 'battle', reveal: 'battle', writing: 'battle', voting: 'vote',
  round_result: 'battle', match_result: 'battle', final: 'final' };
const socket = io({ transports: ['websocket', 'polling'] });

let me = null;          // 내 소켓 id
let S = null;           // 현재 방 상태
let P = null;           // 직전 방 상태
let clockOffset = 0, phaseTotal = 1;
let localKey = '', submittedLocal = false, myVote = null;
let pendingImage = null, pendingImgEl = null;
let bannerKey = '';

/* ---------------- 공통 ---------------- */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800);
}
const playerName = id => S?.players.find(p => p.id === id)?.name;
const playerColor = id => S?.players.find(p => p.id === id)?.color || '#999';

socket.on('err', toast);
socket.on('connect_error', () => toast('서버에 연결 중… (Render 무료 서버는 깨어나는 데 30초~1분 걸려요)'));
socket.on('disconnect', () => {
  if (S) { toast('서버와 연결이 끊겼어요. 다시 접속합니다…'); setTimeout(() => location.reload(), 1800); }
});

/* ---------------- 첫 화면 ---------------- */
try { $('#nick').value = localStorage.getItem('galdcup_nick') || ''; } catch {}
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) $('#code').value = urlRoom.toUpperCase();
function nick() {
  const n = $('#nick').value.trim();
  try { localStorage.setItem('galdcup_nick', n); } catch {}
  return n;
}
$('#btnCreate').onclick = () => {
  const name = nick();
  if (!name) return toast('닉네임을 입력해 주세요');
  socket.emit('createRoom', { name });
};
$('#btnJoin').onclick = () => {
  const name = nick();
  const code = $('#code').value.trim().toUpperCase();
  if (!name) return toast('닉네임을 입력해 주세요');
  if (code.length < 5) return toast('방 코드 5자리를 입력해 주세요');
  socket.emit('joinRoom', { code, name });
};
$('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btnJoin').click(); });

let needDeviceSync = false;
socket.on('joined', ({ code, you, token: tk }) => {
  me = you; token = tk;
  needDeviceSync = true;
  history.replaceState(null, '', '?room=' + code);
});
socket.on('state', st => {
  clockOffset = st.now - Date.now();
  if (!S || S.deadline !== st.deadline || S.phase !== st.phase) phaseTotal = Math.max(1, st.deadline - st.now);
  P = S; S = st;
  render();
  applyMusic();
  if (!$('#musicPanel').classList.contains('hidden')) renderMusicPanel();
  if (S.phase === 'lobby') {
    if (needDeviceSync) { needDeviceSync = false; syncFromDevice(); }
    cacheRoomCards(S.roomCards);
  }
});

/* ---------------- 기기 보관함 ---------------- */
const knownUids = new Set();
let cacheQueue = Promise.resolve();

// 방에 들어오면 이 기기에 저장된 카드를 전부 덱에 다시 올림
async function syncFromDevice() {
  const all = await store.allCards();
  all.forEach(c => knownUids.add(c.uid));
  updateDeviceInfo(all.length);
  if (!all.length) return;
  socket.timeout(20000).emit('offerCards', { cards: all.map(c => ({ uid: c.uid, mine: !!c.mine })) }, async (e, res) => {
    if (e || !res) return;
    let restored = 0;
    if (res.missing.length) toast(`저장된 카드 ${res.missing.length}장을 서버에 다시 올리는 중…`);
    for (const uid of res.missing) {
      const rec = all.find(c => c.uid === uid);
      if (!rec?.blob) continue;
      try {
        const image = await store.blobToDataURL(rec.blob);
        const ok = await new Promise(r => socket.timeout(30000).emit('restoreCard',
          { uid, name: rec.name, ability: rec.ability, author: rec.author, mine: !!rec.mine, image, gimmicks: rec.gimmicks || [], evolveOnly: !!rec.evolveOnly }, (err, out) => r(!err && out?.ok)));
        if (ok) restored++;
      } catch {}
    }
    const n = (res.added || 0) + restored;
    if (n) toast(`기기에 저장된 카드 ${n}장을 덱에 불러왔어요`);
  });
}

// 덱에 있는 카드는 사진까지 이 기기에 저장해 둠 (남이 만든 카드 포함)
const gmSig = c => JSON.stringify([(c.gimmicks || []).map(g => [g.when, g.effect, g.cond, g.target]), !!c.evolveOnly]);
const knownSig = new Map();
function cacheRoomCards(cards) {
  for (const c of cards) {
    const sig = gmSig(c);
    if (knownUids.has(c.uid) && knownSig.get(c.uid) === sig) continue;
    const first = !knownUids.has(c.uid);
    knownUids.add(c.uid);
    knownSig.set(c.uid, sig);
    cacheQueue = cacheQueue.then(async () => {
      const gm = { gimmicks: (c.gimmicks || []).map(({ when, effect, cond, target }) => ({ when, effect, cond, target })), evolveOnly: !!c.evolveOnly };
      const old = await store.getCard(c.uid);
      try {
        if (old) { if (!first || gmSig(old) !== sig) await store.saveCard({ ...old, ...gm }); return; }   // 기믹만 갱신
        const blob = await (await fetch(c.img)).blob();
        await store.saveCard({ uid: c.uid, name: c.name, ability: c.ability, author: c.author, mine: c.authorId === me, blob, ...gm });
        updateDeviceInfo();
      } catch {}
    });
  }
}

async function updateDeviceInfo(n) {
  if (n == null) n = (await store.allCards()).length;
  $('#deviceInfo').textContent = `📱 이 기기에 카드 ${n}장 보관 중 · 다시 접속해도 자동으로 덱에 들어가요`;
}

socket.on('cardRemoved', ({ uid }) => { store.deleteCard(uid).then(() => updateDeviceInfo()); });

$('#btnClearDevice').onclick = async () => {
  if (!confirm('이 기기에 저장된 카드를 모두 지울까요?\n(지금 방 덱에 있는 카드는 그대로 남아요)')) return;
  await store.clearCards();
  updateDeviceInfo(0);
  toast('기기 보관함을 비웠어요');
};

/* ---------------- 대기실 ---------------- */
$$('.tabs button').forEach(b => b.onclick = () => {
  $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  $$('#lobby .tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'maker') updatePreview();
  if (b.dataset.tab === 'chat') { const l = $('#chatLog'); l.scrollTop = l.scrollHeight; }
});
$('#btnCopy').onclick = async () => {
  const link = `${location.origin}/?room=${S.code}`;
  try { await navigator.clipboard.writeText(link); toast('초대 링크를 복사했어요'); }
  catch { toast(link); }
};
$('#btnLeave').onclick = () => { location.href = '/'; };

const sendSettings = () => socket.emit('settings', {
  writeTime: +$('#setWrite').value, voteTime: +$('#setVote').value, cycles: +$('#setCycles').value,
  useLibrary: $('#setLib').checked, playAll3: $('#setAll3').checked,
});
['#setWrite', '#setVote', '#setCycles', '#setLib', '#setAll3'].forEach(s => $(s).onchange = sendSettings);
$('#btnStart').onclick = () => socket.emit('start');

let deckKey = '';
function renderLobby() {
  const isHost = S.hostId === me;
  $('#roomCode').textContent = S.code;
  $('#pCount').textContent = `${S.players.length}/8`;
  $('#playerList').innerHTML = S.players.map(p =>
    `<li><i style="background:${p.color};color:${p.color}"></i><span>${esc(p.name)}</span>${p.id === S.hostId ? ' 👑' : ''}${p.id === me ? ' <em>나</em>' : ''}</li>`).join('');

  const st = S.settings;
  $('#setWrite').value = st.writeTime; $('#setVote').value = st.voteTime; $('#setCycles').value = st.cycles;
  $('#setLib').checked = st.useLibrary; $('#setAll3').checked = st.playAll3;
  $$('#settings select, #settings input').forEach(el => el.disabled = !isHost);
  $('#settingsNote').textContent = isHost ? '' : '(방장만 바꿀 수 있어요)';
  $('#libCount').textContent = S.libraryCount;

  const deckSize = st.useLibrary ? Math.max(S.libraryCount, S.roomCards.length) : S.roomCards.length;
  const okPlayers = S.players.length >= 3, okCards = deckSize >= 2;
  show('#btnStart', isHost);
  $('#btnStart').disabled = !(okPlayers && okCards);
  $('#startHint').textContent = !okPlayers ? `최소 3명이 필요해요 (지금 ${S.players.length}명)`
    : !okCards ? '카드가 최소 2장 필요해요. "카드 만들기" 탭에서 만들어 주세요!'
    : isHost ? `덱 카드 약 ${deckSize}장 · 준비 완료!` : '방장이 시작하기를 기다리는 중…';

  $('#dCount').textContent = S.roomCards.length || '';
  const key = S.roomCards.map(c => c.id + gmSig(c)).join(',') + '|' + S.hostId;
  if (key !== deckKey) {
    deckKey = key;
    $('#deckGrid').innerHTML = S.roomCards.length ? S.roomCards.slice().reverse().map(c => `
      <div class="tile" data-id="${c.id}">
        <img src="${esc(c.img)}" alt="" loading="lazy">
        ${c.evolveOnly ? '<span class="tag">🧬진화형</span>' : ''}${c.gimmicks?.length ? `<span class="tag g">⚡${c.gimmicks.length}</span>` : ''}
        <div class="nm">${esc(c.name)}</div><div class="au">by ${esc(c.author)}</div>
        ${(isHost || c.authorId === me) ? `<button class="del" data-del="${c.id}" title="덱에서 빼기">×</button>` : ''}
      </div>`).join('') : '<p class="hint">아직 카드가 없어요.</p>';
  }
}
$('#deckGrid').addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del) { e.stopPropagation(); if (confirm('이 카드를 방 덱에서 뺄까요?\n(덱에서 빼면 모두의 기기 보관함에서도 지워져요)')) socket.emit('removeCard', { id: del.dataset.del }); return; }
  const tile = e.target.closest('.tile');
  if (tile) openCard(S.roomCards.find(c => c.id === tile.dataset.id));
});

/* 카드 만들기 */
async function resizeImage(file, max) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const r = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let q = 0.86, d = c.toDataURL('image/jpeg', q);
    while (d.length > 1.9e6 && q > 0.4) { q -= 0.12; d = c.toDataURL('image/jpeg', q); }
    const out = new Image(); out.src = d; await out.decode();
    return { dataUrl: d, img: out };
  } finally { URL.revokeObjectURL(url); }
}
$('#photo').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const { dataUrl, img } = await resizeImage(f, 720);
    pendingImage = dataUrl; pendingImgEl = img;
    updatePreview();
  } catch { toast('사진을 읽지 못했어요. 다른 사진을 골라 주세요'); }
  e.target.value = '';
};
const deckChoices = () => (S?.roomCards || []).map(c => ({ uid: c.uid, name: c.name + (c.evolveOnly ? ' (진화형)' : '') }));
let makerGm = gimmickEditor($('#makerGimmicks'), deckChoices, [], false, toast);
let previewTimer = null;
function updatePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => renderCardCanvas($('#previewCanvas'), {
    name: $('#cardName').value.trim() || '캐릭터 이름',
    ability: $('#cardAbility').value.trim() || '능력을 적어 주세요',
    image: pendingImgEl,
    ...makerGm.get(),
  }), 60);
}
$('#cardName').oninput = updatePreview;
$('#makerGimmicks').addEventListener('change', updatePreview);
$('#makerGimmicks').addEventListener('click', e => { if (e.target.closest('button')) setTimeout(updatePreview, 0); });
$('#cardAbility').oninput = () => { $('#abilityCount').textContent = `${$('#cardAbility').value.length}/200`; updatePreview(); };
$('#btnMake').onclick = () => {
  const name = $('#cardName').value.trim(), ability = $('#cardAbility').value.trim();
  if (!pendingImage) return toast('사진을 먼저 골라 주세요');
  if (!name || !ability) return toast('이름과 능력을 모두 적어 주세요');
  const btn = $('#btnMake');
  btn.disabled = true; btn.textContent = '만드는 중…';
  const uid = store.newUid();
  const image = pendingImage;
  const gm = makerGm.get();
  socket.timeout(20000).emit('createCard', { name, ability, image, uid, ...gm }, async (to, res) => {
    btn.disabled = false; btn.textContent = '카드 만들기';
    if (to) return toast('응답이 없어요. 다시 시도해 주세요');
    if (!res?.ok) return;
    knownUids.add(uid);
    knownSig.set(uid, gmSig(res.card));
    await store.saveCard({ uid, name, ability, author: res.card.author, mine: true, blob: await store.dataURLToBlob(image), ...gm });
    makerGm.reset();
    updateDeviceInfo();
    toast(`"${name}" 카드 완성!`);
    pendingImage = null; pendingImgEl = null;
    $('#cardName').value = ''; $('#cardAbility').value = ''; $('#abilityCount').textContent = '0/200';
    updatePreview();
    $('.tabs button[data-tab="deck"]').click();
  });
};

/* 채팅 */
function addChat(m) {
  const log = $('#chatLog');
  const d = document.createElement('div');
  if (m.sys) { d.className = 'sys'; d.textContent = m.text; }
  else d.innerHTML = `<b style="color:${esc(m.color)}">${esc(m.name)}</b>${esc(m.text)}`;
  log.appendChild(d);
  while (log.children.length > 120) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}
socket.on('chatHistory', list => { $('#chatLog').innerHTML = ''; list.forEach(addChat); });
socket.on('chat', addChat);
$('#chatForm').onsubmit = e => {
  e.preventDefault();
  const t = $('#chatInput').value.trim();
  if (t) socket.emit('chat', { text: t });
  $('#chatInput').value = '';
};

/* 카드 확대 */
let modalCard = null, modalGm = null;
function openCard(card) {
  if (!card) return;
  modalCard = card;
  renderCardCanvas($('#modalCanvas'), card);
  const gl = describeAll(card).map(t => `<div class="gm-list">${esc(t)}</div>`).join('');
  $('#modalText').innerHTML = `<b>${esc(card.name)}</b>\n${esc(card.ability)}\n${gl}<small style="color:var(--muted)">만든 사람: ${esc(card.author || '?')}</small>`;
  const canEdit = S?.phase === 'lobby' && !card.hidden && (S.hostId === me || card.authorId === me) && S.roomCards.some(c => c.id === card.id);
  show('#modalEdit', canEdit); show('#modalSave', false); show('#modalGm', false);
  show('#modal', true);
}
$('#modalEdit').onclick = () => {
  const others = () => deckChoices().filter(c => c.uid !== modalCard.uid);
  modalGm = gimmickEditor($('#modalGm'), others, modalCard.gimmicks || [], modalCard.evolveOnly, toast);
  show('#modalGm', true); show('#modalEdit', false); show('#modalSave', true);
};
$('#modalSave').onclick = () => {
  socket.emit('editCard', { id: modalCard.id, ...modalGm.get() });
  toast('기믹을 저장했어요');
  show('#modal', false);
};
$('#modalClose').onclick = () => show('#modal', false);
$('#modal').onclick = e => { if (e.target.id === 'modal') show('#modal', false); };
stage.onCardTap = openCard;

/* ---------------- 게임 ---------------- */
const PHASE_LABEL = {
  match_intro: '대결 준비', reveal: '카드 공개', writing: '논리 작성 중', voting: '투표 중',
  round_result: '라운드 결과', match_result: '경기 결과', final: '최종 결과',
};

function applyBanner(key, html) {
  const b = $('#banner');
  if (!html) { b.classList.add('hidden'); bannerKey = ''; return; }
  b.classList.remove('hidden');
  if (key !== bannerKey) {
    bannerKey = key;
    b.innerHTML = html;
    b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
  }
}

function mySideNow() {
  const m = S.match;
  if (!m) return null;
  return m.a === me ? 'A' : m.b === me ? 'B' : null;
}

function renderGame() {
  const m = S.match, r = S.round, side = mySideNow();
  const nA = m ? (playerName(m.a) || m.nameA) : '', nB = m ? (playerName(m.b) || m.nameB) : '';

  $('#phaseLabel').textContent = PHASE_LABEL[S.phase] || '';
  $('#matchLabel').innerHTML = m
    ? `경기 ${S.matchNo}/${S.matchTotal} · R${Math.max(1, m.roundNo)} · <span class="cA">${esc(nA)}</span> ${m.winsA}:${m.winsB} <span class="cB">${esc(nB)}</span>`
    : '';

  const key = `${S.matchNo}-${m?.roundNo}`;
  if (key !== localKey) { localKey = key; submittedLocal = false; myVote = null; $('#argText').value = ''; $('#argCount').textContent = '0/600'; }

  // 패널은 마지막에 한 번만 켜고 끔 (작성 중 입력창이 깜빡이거나 키보드가 닫히지 않게)
  const vis = { '#writePanel': false, '#votePanel': false, '#waitPanel': false, '#finalPanel': false };
  let banner = null;
  const show = (sel, on) => { vis[sel] = on; };
  const setBanner = (k, h) => { banner = [k, h]; };

  switch (S.phase) {
    case 'match_intro':
      setBanner('intro' + S.matchNo, `<h2>제 ${S.matchNo} 경기</h2>
        <div class="vsline"><span class="cA">${esc(nA)}</span> &nbsp;VS&nbsp; <span class="cB">${esc(nB)}</span></div>
        <p>${side ? '🎤 당신이 발표자예요! 곧 카드가 공개돼요' : '🧑‍⚖️ 당신은 평가자예요'}</p>`);
      break;
    case 'reveal':
      setBanner('reveal' + key, `<h2>라운드 ${m.roundNo} · 카드 공개!</h2>
        <p><span class="cA">${esc(r.cardA.name)}</span> vs <span class="cB">${esc(r.cardB.name)}</span></p>${eventList(r.events)}`);
      break;
    case 'writing': {
      const done = side && (r['submitted' + side] || submittedLocal);
      if (side && !done) {
        const mine = side === 'A' ? r.cardA : r.cardB, opp = side === 'A' ? r.cardB : r.cardA;
        $('#myDot').style.background = side === 'A' ? 'var(--blue)' : 'var(--red)';
        $('#myCardName').textContent = mine.name;
        $('#oppCardName').textContent = opp.name;
        const gl = [...describeAll(mine).map(t => '내 카드 ' + t), ...describeAll(opp).map(t => '상대 카드 ' + t)];
        if (opp.hidden) gl.push('🙈 상대 카드의 능력이 숨겨져 있어요');
        if (r.events?.length) gl.push(...r.events.map(e => '📢 ' + e.text));
        $('#writeGm').innerHTML = gl.map(esc).join('<br>');
        $('#btnMyCard').onclick = () => openCard(mine);
        $('#btnOppCard').onclick = () => openCard(opp);
        show('#writePanel', true);
      } else {
        const w = $('#waitPanel');
        w.innerHTML = side
          ? '✅ 제출 완료! 상대가 다 쓸 때까지 기다리는 중…'
          : `✍️ 발표자들이 개같은 논리를 짜는 중…<br><small>${esc(nA)} ${r.submittedA ? '✅' : '⌛'} · ${esc(nB)} ${r.submittedB ? '✅' : '⌛'} · 카드를 탭하면 크게 볼 수 있어요</small>`;
        show('#waitPanel', true);
      }
      break;
    }
    case 'voting':
    case 'round_result': {
      fillArgs(m, r, nA, nB);
      const evaluator = !side;
      $$('.btn.vote').forEach(b => {
        b.classList.toggle('hidden', !evaluator || S.phase !== 'voting');
        b.classList.toggle('on', b.dataset.side === myVote);
      });
      if (S.phase === 'voting') {
        $('#voteTitle').textContent = evaluator ? '🗳️ 더 설득력 있는(?) 논리에 투표하세요' : '🗳️ 평가자들이 투표하는 중… 두근두근';
        $('#voteStatus').textContent = `${r.voteCount}/${r.voterTotal}명 투표함${evaluator && myVote ? ' · 마감 전엔 바꿀 수 있어요' : ''}`
          + (r.events?.length ? ' · 이번 라운드 기믹: ' + r.events.map(e => e.text).join(' / ') : '');
        show('#votePanel', true);
      } else {
        const res = r.result;
        const wn = res.winner === 'A' ? nA : res.winner === 'B' ? nB : null;
        setBanner('rr' + key, `<h2>${wn ? `<span class="c${res.winner}">${esc(wn)}</span> 승리!` : '무승부!'}</h2>
          <div class="vsline"><span class="cA">${res.votesA}</span> : <span class="cB">${res.votesB}</span></div>
          <p>경기 스코어 ${m.winsA} : ${m.winsB}${(res.votesA !== res.rawA || res.votesB !== res.rawB) ? ` · 실제 투표 ${res.rawA}:${res.rawB} (기믹 보정)` : ''}</p>${eventList(res.events)}`);
        $('#voteTitle').textContent = '이번 라운드의 논리';
        $('#voteStatus').textContent = '';
        show('#votePanel', true);
      }
      break;
    }
    case 'match_result': {
      const wn = m.winner === 'A' ? nA : m.winner === 'B' ? nB : null;
      setBanner('mr' + S.matchNo, `<h2>${wn ? `🏆 <span class="c${m.winner}">${esc(wn)}</span> 경기 승리` : '🤝 경기 무승부'}</h2>
        <div class="vsline">${m.winsA} : ${m.winsB}</div>
        <p>${m.forfeit ? '상대가 나가서 기권승이에요' : `이번 경기 득표 ${m.votesA} : ${m.votesB}`}</p>
        <p><small>${S.matchNo < S.matchTotal ? '다음 경기 준비 중…' : '곧 최종 결과가 나와요!'}</small></p>`);
      break;
    }
    case 'final': {
      const rk = S.final?.ranking || [];
      $('#ranking').innerHTML = rk.map((p, i) => `
        <li class="${i === 0 ? 'first' : ''}"><span class="no">${['🥇', '🥈', '🥉'][i] || i + 1}</span>
          <i class="dot" style="background:${p.color};color:${p.color}"></i>
          <b>${esc(p.name)}</b> <small>경기 ${p.matchWins}승 · 라운드 ${p.roundWins}승</small>
          <span class="v">${p.votes}표</span></li>`).join('');
      const isHost = S.hostId === me;
      show('#btnLobby', isHost);
      $('#finalHint').textContent = isHost ? '' : '방장이 대기실로 돌아가면 다시 할 수 있어요';
      show('#finalPanel', true);
      break;
    }
  }
  for (const [sel, on] of Object.entries(vis)) $(sel).classList.toggle('hidden', !on);
  applyBanner(banner?.[0] || '', banner?.[1] || null);
  renderBoard();
}

function eventList(evs) {
  if (!evs?.length) return '';
  return `<ul class="events">${evs.map(e => `<li class="c${e.side}">${esc(e.text)}</li>`).join('')}</ul>`;
}

function fillArgs(m, r, nA, nB) {
  $('#argAName').textContent = nA; $('#argBName').textContent = nB;
  $('#argACard').textContent = '🃏 ' + r.cardA.name; $('#argBCard').textContent = '🃏 ' + r.cardB.name;
  $('#argACard').onclick = () => openCard(r.cardA); $('#argBCard').onclick = () => openCard(r.cardB);
  $('#argAText').textContent = r.textA || ''; $('#argBText').textContent = r.textB || '';
}

$$('.btn.vote').forEach(b => b.onclick = () => {
  myVote = b.dataset.side;
  socket.emit('vote', { side: myVote });
  $$('.btn.vote').forEach(x => x.classList.toggle('on', x.dataset.side === myVote));
});

let draftTimer = null;
$('#argText').oninput = () => {
  $('#argCount').textContent = `${$('#argText').value.length}/600`;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => socket.emit('draft', { text: $('#argText').value }), 700);
};
$('#btnSubmit').onclick = () => {
  const text = $('#argText').value.trim();
  if (!text && !confirm('아무것도 안 쓰고 제출할까요?')) return;
  submittedLocal = true;
  socket.emit('submit', { text });
  renderGame(); syncSheet();
};

function renderBoard() {
  const list = S.players.slice().sort((a, b) => b.votes - a.votes || b.matchWins - a.matchWins);
  $('#board').innerHTML = '<b>누적 순위</b>' + list.map((p, i) =>
    `<div class="rk">${i + 1}. <i class="dot" style="background:${p.color};color:${p.color}"></i>${esc(p.name)} <small>${p.matchWins}승</small><span class="v">${p.votes}표</span></div>`).join('');
}
$('#btnBoard').onclick = () => $('#board').classList.toggle('hidden');
$('#btnLobby').onclick = () => socket.emit('backToLobby');

/* ---------------- 화면 + 3D 동기화 ---------------- */
function render() {
  if (!S) return;
  const inLobby = S.phase === 'lobby';
  show('#home', false);
  stage.sign.visible = true;
  show('#lobby', inLobby);
  show('#hud', !inLobby);
  if (inLobby) renderLobby(); else renderGame();
  syncStage();
  syncSheet();
}

function syncStage() {
  const m = S.match, r = S.round, phase = S.phase;
  stage.syncPlayers(S.players, phase, m ? { A: m.a, B: m.b } : null, S.final);
  stage.setCarousel(phase === 'lobby' ? S.roomCards : []);

  if (r && ['reveal', 'writing', 'voting', 'round_result'].includes(phase)) stage.showCards(r.cardA, r.cardB, `${S.matchNo}-${m.roundNo}`);
  else stage.clearCards();

  if (phase === 'lobby') stage.setCamera('lobby');
  else if (phase === 'match_intro') stage.setCamera('intro');
  else if (phase === 'round_result') stage.setCamera('result', r.result.winner === 'A' ? -2.6 : r.result.winner === 'B' ? 2.6 : 0);
  else if (phase === 'match_result') stage.setCamera('result', m.winner === 'A' ? -2.6 : m.winner === 'B' ? 2.6 : 0);
  else if (phase === 'final') stage.setCamera('final');
  else stage.setCamera('cards');

  // 머리 위 상태 말풍선
  stage.clearStatuses();
  if (phase === 'writing' && m) {
    stage.setStatus(m.a, r.submittedA ? '✅' : '✍️');
    stage.setStatus(m.b, r.submittedB ? '✅' : '✍️');
  } else if (phase === 'voting' && m) {
    S.players.forEach(p => { if (p.id !== m.a && p.id !== m.b) stage.setStatus(p.id, '🤔'); });
  }

  music.setMode(MUSIC_MODE[phase] || 'lobby');

  // 단계가 바뀌는 순간의 연출
  const entered = ph => phase === ph && P?.phase !== ph;
  if (entered('reveal')) {
    setTimeout(() => music.swoosh(), 500);
    (r.events || []).forEach((ev, i) => setTimeout(() => {
      const x = ev.side === 'A' ? -2.6 : 2.6;
      stage.celebrateAt(x, 4.1, 0.2, ev.type === 'evolve' ? 120 : 50);
      if (ev.type === 'evolve') music.fanfare(false);
    }, 2400 + i * 500));
  }
  if (entered('round_result')) {
    const d = 400 + r.result.ballots.length * 220 + 900;
    setTimeout(() => (r.result.winner ? music.fanfare(false) : music.boo()), d);
  }
  if (entered('match_result')) { if (m.winner) music.fanfare(false); else music.boo(); }
  if (entered('final')) setTimeout(() => music.fanfare(true), 600);
  if (entered('round_result')) {
    stage.playVotes(r.result.ballots, m);
    const delay = 400 + r.result.ballots.length * 220 + 900;
    if (r.result.winner) setTimeout(() => stage.celebrate(r.result.winner), delay);
  }
  if (entered('match_result') && m.winner) {
    const x = m.winner === 'A' ? -2.6 : 2.6;
    stage.celebrateAt(x, 2.6, 0, 140);
  }
  if (entered('final')) {
    setTimeout(() => stage.celebrateAt(0, 3.5, -0.8, 220), 700);
    setTimeout(() => stage.celebrateAt(-2.6, 3, 0, 90), 1300);
    setTimeout(() => stage.celebrateAt(2.6, 3, 0, 90), 1600);
  }
}

// 아래쪽 패널 높이만큼 3D 화면을 위로 올려서 무대가 가려지지 않게
function syncSheet() {
  requestAnimationFrame(() => {
    let h = 0;
    if (S?.phase === 'lobby') {
      const l = $('#lobby');
      if (innerWidth <= 700) h = l.getBoundingClientRect().height;
    } else {
      const sh = $$('.sheet').find(s => !s.classList.contains('hidden'));
      if (sh) h = sh.getBoundingClientRect().height;
    }
    stage.setViewShift(Math.min(h, innerHeight * 0.62));
  });
}
addEventListener('resize', syncSheet);

/* 타이머 */
(function loop() {
  requestAnimationFrame(loop);
  const num = $('#timerNum'), bar = $('#timerBar');
  if (!S || !S.deadline) { bar.style.visibility = 'hidden'; num.textContent = ''; music.setIntensity(0); return; }
  bar.style.visibility = 'visible';
  const left = Math.max(0, S.deadline - (Date.now() + clockOffset));
  bar.firstElementChild.style.transform = `scaleX(${Math.min(1, left / phaseTotal)})`;
  num.textContent = Math.ceil(left / 1000);
  num.classList.toggle('urgent', left < 10000 && S.phase === 'writing');
  music.setIntensity((S.phase === 'writing' || S.phase === 'voting') && left < 10000 ? 1 : 0);   // 마감 10초 전엔 비트가 빨라짐
})();

updatePreview();
