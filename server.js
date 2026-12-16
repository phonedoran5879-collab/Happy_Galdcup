'use strict';
/*
 * 행복한 서버 갈드컵 - 게임 서버
 * Express(정적 파일·카드 이미지) + Socket.IO(방·게임 진행)
 */
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const IMG_DIR = path.join(DATA_DIR, 'img');
const CARDS_FILE = path.join(DATA_DIR, 'cards.json');
const MUSIC_DIR = path.join(DATA_DIR, 'music');
const MAX_MUSIC_BYTES = 15 * 1024 * 1024;

const MAX_PLAYERS = 8;
const MIN_PLAYERS = 3;          // 발표자 2 + 평가자 1 이상
const MAX_LIBRARY = 500;        // 서버에 보관하는 카드 최대 수
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const NAME_MAX = 20;
const ABILITY_MAX = 200;
const ARG_MAX = 600;
const WRITE_TIMES = [45, 60, 90, 120, 180];
const VOTE_TIMES = [15, 20, 30, 45, 60];
const COLORS = ['#ff5d73', '#4dabff', '#ffd43b', '#51cf66', '#cc5de8', '#ff922b', '#22d3ee', '#f783ac'];
const SPEED = +process.env.TIME_SCALE || 1;   // 테스트용 (기본 1)
const T = { intro: 4000 / SPEED, reveal: 3500 / SPEED, roundResult: 6500 / SPEED, matchResult: 6000 / SPEED };

fs.mkdirSync(IMG_DIR, { recursive: true });
fs.mkdirSync(MUSIC_DIR, { recursive: true });
for (const f of fs.readdirSync(MUSIC_DIR)) fs.unlink(path.join(MUSIC_DIR, f), () => {});   // 방은 재시작하면 사라지므로 음악도 정리

/* ---------------- 카드 라이브러리 (서버 저장) ---------------- */
let library = [];
try { library = JSON.parse(fs.readFileSync(CARDS_FILE, 'utf8')); } catch { library = []; }
library = library.filter(c => c && c.id && fs.existsSync(path.join(IMG_DIR, path.basename(c.img || ''))));
const cardMap = new Map(library.map(c => [c.id, c]));
const uidMap = new Map(library.map(c => [c.uid || c.id, c]));   // 기기에 저장된 카드와 짝을 맞추는 고유 번호
const UID_RE = /^[A-Za-z0-9_-]{8,64}$/;
let saveTimer = null;
function saveLibrary() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(CARDS_FILE, JSON.stringify(library), () => {}), 400);
}
function addToLibrary(card) {
  library.push(card);
  cardMap.set(card.id, card);
  uidMap.set(card.uid || card.id, card);
  while (library.length > MAX_LIBRARY) {
    const old = library.shift();
    cardMap.delete(old.id);
    uidMap.delete(old.uid || old.id);
    fs.unlink(path.join(IMG_DIR, path.basename(old.img)), () => {});
  }
  saveLibrary();
}
/* ---------------- 기믹 ---------------- */
// 언제(when) → 무엇을(effect). 등장형은 카드 공개 때, 결과형은 투표 결과가 나온 뒤 발동
const WHEN_APPEAR = ['appear', 'final_round', 'vs_card'];
const WHEN_RESULT = ['lose', 'win', 'lose_zero', 'win_all'];
const FX_APPEAR = ['evolve', 'vote_plus', 'vote_minus', 'hide', 'swap', 'shield'];
const FX_RESULT = ['evolve', 'stay', 'bonus'];
function cleanGimmicks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const g of list.slice(0, 3)) {
    if (!g || typeof g !== 'object') continue;
    const when = String(g.when), effect = String(g.effect);
    const ap = WHEN_APPEAR.includes(when);
    if (!ap && !WHEN_RESULT.includes(when)) continue;
    if (!(ap ? FX_APPEAR : FX_RESULT).includes(effect)) continue;
    const o = { when, effect };
    if (when === 'vs_card') { if (!UID_RE.test(String(g.cond || ''))) continue; o.cond = String(g.cond); }
    if (effect === 'evolve') { if (!UID_RE.test(String(g.target || ''))) continue; o.target = String(g.target); }
    out.push(o);
  }
  return out;
}
const publicCard = c => c && {
  id: c.id, name: c.name, ability: c.ability, img: c.img, author: c.author, authorId: c.authorId, uid: c.uid || c.id,
  evolveOnly: !!c.evolveOnly,
  gimmicks: (c.gimmicks || []).map(g => ({ ...g, targetName: g.target ? uidMap.get(g.target)?.name || null : undefined, condName: g.cond ? uidMap.get(g.cond)?.name || null : undefined })),
};
// 한국어 조사 (받침에 따라 이/가, 을/를, 와/과, 으로/로)
function josa(word, pair) {
  const w = String(word), c = w.charCodeAt(w.length - 1);
  const [a, b] = pair.split('/');
  if (c < 0xac00 || c > 0xd7a3) return pair === '으로/로' ? `${w}(으)로` : `${w}${a}(${b})`;
  const jong = (c - 0xac00) % 28;
  if (pair === '으로/로') return w + (jong === 0 || jong === 8 ? '로' : '으로');
  return w + (jong ? a : b);
}
const isNormal = id => { const c = cardMap.get(id); return c && !c.evolveOnly; };

/* ---------------- HTTP ---------------- */
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use('/img', express.static(IMG_DIR, { maxAge: '7d' }));
app.get('/health', (_req, res) => res.send('ok'));
app.get('/api/library', (_req, res) => res.json(library.map(publicCard)));
app.use('/music', express.static(MUSIC_DIR, { maxAge: '1h' }));

// 방장이 올린 mp3를 방 BGM으로
function hostRoom(req, res) {
  const room = rooms.get(String(req.params.code || '').toUpperCase());
  if (!room) { res.status(404).json({ msg: '방을 찾을 수 없어요' }); return null; }
  const host = room.players.get(room.hostId);
  if (!host || host.token !== req.get('x-token')) { res.status(403).json({ msg: '방장만 바꿀 수 있어요' }); return null; }
  return room;
}
function clearRoomMusic(room) {
  if (room.music) fs.unlink(path.join(MUSIC_DIR, path.basename(room.music.url)), () => {});
  room.music = null;
}
app.post('/api/music/:code', express.raw({ type: () => true, limit: MAX_MUSIC_BYTES }), (req, res) => {
  const room = hostRoom(req, res);
  if (!room) return;
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length < 1000) return res.status(400).json({ msg: '파일이 비어 있어요' });
  const mp3 = buf.slice(0, 3).toString() === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  if (!mp3) return res.status(415).json({ msg: 'mp3 파일만 올릴 수 있어요' });
  let name = '음악';
  try { name = decodeURIComponent(req.get('x-name') || '음악'); } catch {}
  name = cleanText(name.replace(/\.mp3$/i, ''), 60) || '음악';
  const file = `${room.code}-${crypto.randomBytes(6).toString('hex')}.mp3`;
  fs.writeFile(path.join(MUSIC_DIR, file), buf, e => {
    if (e) return res.status(500).json({ msg: '저장하지 못했어요' });
    if (!rooms.has(room.code)) { fs.unlink(path.join(MUSIC_DIR, file), () => {}); return res.status(404).json({ msg: '방이 사라졌어요' }); }
    clearRoomMusic(room);
    room.music = { url: `/music/${file}`, name };
    sysChat(room, `🎵 방 BGM: ${name}`);
    broadcast(room);
    res.json({ ok: true });
  });
});
app.delete('/api/music/:code', (req, res) => {
  const room = hostRoom(req, res);
  if (!room) return;
  clearRoomMusic(room);
  sysChat(room, '🎵 기본 BGM으로 돌아갔어요');
  broadcast(room);
  res.json({ ok: true });
});
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ msg: '파일이 너무 커요 (최대 15MB)' });
  res.status(500).json({ msg: '서버 오류' });
});

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 4e6 });

/* ---------------- 유틸 ---------------- */
function cleanText(s, max, multi = false) {
  let t = String(s ?? '');
  t = multi
    ? t.replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n')
    : t.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return t.trim().slice(0, max);
}
function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from({ length: 5 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function imageOk(type, buf) {
  if (type === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (type === 'png') return buf.slice(0, 4).toString('hex') === '89504e47';
  if (type === 'webp') return buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  return false;
}

/* ---------------- 방 ---------------- */
const rooms = new Map();

function newRoom(hostId) {
  const room = {
    code: makeCode(), hostId,
    players: new Map(), order: [],
    settings: { writeTime: 90, voteTime: 30, cycles: 1, useLibrary: true, playAll3: false },
    phase: 'lobby',
    roomCards: [], deck: [], used: new Set(),
    schedule: [], matchIdx: -1, match: null, round: null,
    timer: null, deadline: 0, final: null, chat: [], carry: {}, music: null,
  };
  rooms.set(room.code, room);
  return room;
}

function evaluators(room) {
  const m = room.match;
  return room.order.filter(id => room.players.has(id) && (!m || (id !== m.a && id !== m.b)));
}
function sideOf(room, id) {
  const m = room.match;
  if (!m) return null;
  return id === m.a ? 'A' : id === m.b ? 'B' : null;
}

function maskCard(c) {
  return { ...publicCard(c), ability: '❓ 상대 기믹 때문에 능력이 숨겨졌어요!', gimmicks: [], hidden: true };
}
function view(room, forId) {
  const m = room.match, r = room.round;
  const showTexts = ['voting', 'round_result', 'match_result'].includes(room.phase);
  const early = ['reveal', 'writing'].includes(room.phase);
  const cardFor = s => {
    const c = r['card' + s];
    const oppId = m && (s === 'A' ? m.b : m.a);
    return r.hidden?.[s] && early && forId === oppId ? maskCard(c) : publicCard(c);
  };
  return {
    code: room.code, hostId: room.hostId, phase: room.phase, settings: room.settings,
    deadline: room.deadline, now: Date.now(), music: room.music,
    players: room.order.map(id => room.players.get(id)).filter(Boolean).map(p => ({
      id: p.id, name: p.name, color: p.color, votes: p.votes, matchWins: p.matchWins, roundWins: p.roundWins,
    })),
    roomCards: room.roomCards.map(id => publicCard(cardMap.get(id))).filter(Boolean),
    libraryCount: library.length,
    matchNo: room.matchIdx + 1, matchTotal: room.schedule.length,
    match: m && {
      a: m.a, b: m.b, nameA: m.nameA, nameB: m.nameB, winsA: m.winsA, winsB: m.winsB,
      votesA: m.votesA, votesB: m.votesB, roundNo: m.roundNo, history: m.history,
      winner: m.winner || null, forfeit: !!m.forfeit,
    },
    round: r && {
      cardA: cardFor('A'), cardB: cardFor('B'), events: r.events || [],
      submittedA: r.submittedA, submittedB: r.submittedB,
      textA: showTexts ? r.textA : null, textB: showTexts ? r.textB : null,
      voteCount: r.votes.size, voterTotal: evaluators(room).length,
      result: r.result,
    },
    final: room.final,
  };
}
function broadcast(room) { for (const id of room.order) io.to(id).emit('state', view(room, id)); }
function sysChat(room, text) {
  const msg = { sys: true, text, t: Date.now() };
  room.chat.push(msg); if (room.chat.length > 60) room.chat.shift();
  io.to(room.code).emit('chat', msg);
}

function setPhase(room, phase, ms, next) {
  clearTimeout(room.timer);
  room.timer = null;
  room.phase = phase;
  room.deadline = ms ? Date.now() + ms : 0;
  if (ms && next) room.timer = setTimeout(() => { if (rooms.has(room.code)) next(room); }, ms);
  broadcast(room);
}

/* ---------------- 게임 흐름 ---------------- */
function buildDeck(room) {
  const ids = new Set(room.roomCards.filter(id => cardMap.has(id)));
  if (room.settings.useLibrary) library.forEach(c => ids.add(c.id));
  return shuffle([...ids]);
}

function buildSchedule(room) {
  const sched = [];
  for (let c = 0; c < room.settings.cycles; c++) {
    const s = shuffle(room.order.slice());
    for (let i = 0; i + 1 < s.length; i += 2) sched.push([s[i], s[i + 1]]);
    if (s.length % 2 === 1) {             // 홀수면 남은 한 명은 무작위 상대와 한 번 더
      const last = s[s.length - 1];
      const others = s.slice(0, -1);
      sched.push([last, others[crypto.randomInt(others.length)]]);
    }
  }
  return sched;
}

function startGame(room) {
  room.deck = buildDeck(room);
  if (room.deck.filter(isNormal).length < 2) return false;
  room.carry = {};
  for (const p of room.players.values()) { p.votes = 0; p.matchWins = 0; p.roundWins = 0; }
  room.used.clear();
  room.schedule = buildSchedule(room);
  room.matchIdx = -1;
  room.final = null;
  sysChat(room, `게임 시작! 총 ${room.schedule.length}경기`);
  nextMatch(room);
  return true;
}

function nextMatch(room) {
  room.matchIdx++;
  while (room.matchIdx < room.schedule.length) {
    const [a, b] = room.schedule[room.matchIdx];
    if (room.players.has(a) && room.players.has(b)) break;
    room.matchIdx++;
  }
  if (room.matchIdx >= room.schedule.length || room.players.size < MIN_PLAYERS) return finish(room);
  const [a, b] = room.schedule[room.matchIdx];
  room.match = {
    a, b, nameA: room.players.get(a).name, nameB: room.players.get(b).name,
    winsA: 0, winsB: 0, votesA: 0, votesB: 0, roundNo: 0, history: [],
  };
  room.round = null;
  room.carry = {};
  setPhase(room, 'match_intro', T.intro, nextRound);
}

function drawCard(room, ...exclude) {
  // 진화 전용 카드는 무작위로 뽑히지 않음
  let pool = room.deck.filter(id => !room.used.has(id) && !exclude.includes(id) && isNormal(id));
  if (pool.length === 0) {
    room.used.clear();
    pool = room.deck.filter(id => !exclude.includes(id) && isNormal(id));
  }
  if (pool.length === 0) pool = room.deck.filter(isNormal);
  const id = pool[crypto.randomInt(pool.length)];
  room.used.add(id);
  return cardMap.get(id);
}

function nextRound(room) {
  const m = room.match;
  m.roundNo++;
  const carry = room.carry || {};
  room.carry = {};
  const events = [];
  const pick = (s, ...ex) => {
    const c = carry[s] && cardMap.get(carry[s].id);
    if (c) { events.push({ side: s, type: carry[s].type, text: carry[s].type === 'evolve' ? `🧬 진화한 ${c.name} 등장!` : `🔁 ${c.name} 연속 출전!` }); return c; }
    return drawCard(room, ...ex);
  };
  const cardA = pick('A');
  const cardB = pick('B', cardA.id);
  const r = room.round = {
    cardA, cardB, textA: '', textB: '', draftA: '', draftB: '',
    submittedA: false, submittedB: false, votes: new Map(), result: null,
    events, hidden: { A: false, B: false },
    mods: { plusA: 0, plusB: 0, minusA: 0, minusB: 0, shieldA: false, shieldB: false },
  };
  applyAppear(room, r, m);
  setPhase(room, 'reveal', T.reveal + (r.events.length ? 2500 / SPEED : 0), startWriting);
}

// 등장형 기믹 (등장 시 / 3라운드 등장 / 특정 카드와 맞붙을 때)
function applyAppear(room, r, m) {
  const orig = { A: r.cardA, B: r.cardB };
  for (const s of ['A', 'B']) {
    const o = s === 'A' ? 'B' : 'A';
    const card = orig[s];
    for (const g of card.gimmicks || []) {
      if (!WHEN_APPEAR.includes(g.when)) continue;
      if (g.when === 'final_round' && m.roundNo !== 3) continue;
      if (g.when === 'vs_card' && (orig[o].uid || orig[o].id) !== g.cond) continue;
      const pre = g.when === 'vs_card' ? `⚔️ ${josa(orig[o].name, '과/와')} 마주친 ` : g.when === 'final_round' ? '🔥 3라운드! ' : '';
      if (g.effect === 'evolve') {
        const t = uidMap.get(g.target);
        if (!t) continue;
        r['card' + s] = t;
        r.events.push({ side: s, type: 'evolve', text: `${pre}🧬 ${card.name} → ${t.name} 진화!` });
      } else if (g.effect === 'vote_plus') {
        r.mods['plus' + s]++;
        r.events.push({ side: s, type: 'buff', text: `${pre}⬆️ ${card.name}: 이번 라운드 득표 +1` });
      } else if (g.effect === 'vote_minus') {
        r.mods['minus' + o]++;
        r.events.push({ side: s, type: 'debuff', text: `${pre}⬇️ ${card.name}: 상대 득표 -1` });
      } else if (g.effect === 'hide') {
        r.hidden[s] = true;
        r.events.push({ side: s, type: 'hide', text: `${pre}🙈 ${card.name}의 능력이 상대 발표자에게 숨겨졌다!` });
      } else if (g.effect === 'swap') {
        const before = r['card' + o];
        const t = drawCard(room, r.cardA.id, r.cardB.id);
        r['card' + o] = t;
        r.events.push({ side: s, type: 'swap', text: `${pre}🔀 ${josa(card.name, '이/가')} 상대 카드 ${josa(before.name, '을/를')} ${josa(t.name, '으로/로')} 바꿔 버렸다!` });
      } else if (g.effect === 'shield') {
        r.mods['shield' + s] = true;
        r.events.push({ side: s, type: 'shield', text: `${pre}🛡️ ${card.name}: 이번 라운드에서 지면 무승부 처리` });
      }
    }
  }
}

function startWriting(room) {
  setPhase(room, 'writing', room.settings.writeTime * 1000, startVoting);
}

function startVoting(room) {
  const r = room.round;
  for (const s of ['A', 'B']) {
    if (!r['submitted' + s]) r['text' + s] = r['draft' + s];
    if (!r['text' + s]) r['text' + s] = '(제한 시간 안에 아무 말도 못 했다…)';
  }
  if (evaluators(room).length === 0) return endRound(room);
  setPhase(room, 'voting', room.settings.voteTime * 1000, endRound);
}

function endRound(room) {
  const r = room.round, m = room.match;
  let va = 0, vb = 0;
  const ballots = [];
  for (const [voter, side] of r.votes) {
    if (!room.players.has(voter)) continue;
    ballots.push({ voter, side });
    if (side === 'A') va++; else vb++;
  }
  const rawA = va, rawB = vb;
  const md = r.mods || {};
  va = Math.max(0, va + (md.plusA || 0) - (md.minusA || 0));
  vb = Math.max(0, vb + (md.plusB || 0) - (md.minusB || 0));
  let winner = va > vb ? 'A' : vb > va ? 'B' : null;
  const rEvents = [];
  if (winner === 'B' && md.shieldA) { winner = null; rEvents.push({ side: 'A', type: 'shield', text: `🛡️ ${r.cardA.name}의 방패 발동! 패배가 무승부로` }); }
  else if (winner === 'A' && md.shieldB) { winner = null; rEvents.push({ side: 'B', type: 'shield', text: `🛡️ ${r.cardB.name}의 방패 발동! 패배가 무승부로` }); }
  const pA = room.players.get(m.a), pB = room.players.get(m.b);
  m.votesA += va; m.votesB += vb;
  if (pA) pA.votes += va;
  if (pB) pB.votes += vb;
  if (winner === 'A') { m.winsA++; if (pA) pA.roundWins++; }
  if (winner === 'B') { m.winsB++; if (pB) pB.roundWins++; }
  // 결과형 기믹 (지면 / 이기면 / 0표로 지면 / 만장일치로 이기면)
  for (const s of ['A', 'B']) {
    const card = r['card' + s];
    const won = winner === s, lost = !!winner && winner !== s;
    const mine = s === 'A' ? rawA : rawB, opp = s === 'A' ? rawB : rawA;
    for (const g of card.gimmicks || []) {
      const ok = (g.when === 'lose' && lost) || (g.when === 'win' && won)
        || (g.when === 'lose_zero' && lost && mine === 0) || (g.when === 'win_all' && won && opp === 0 && ballots.length > 0);
      if (!ok) continue;
      const pre = { lose: '💥 패배! ', win: '🏅 승리! ', lose_zero: '💀 0표 패배! ', win_all: '👑 만장일치! ' }[g.when];
      if (g.effect === 'evolve') {
        const t = uidMap.get(g.target);
        if (!t) continue;
        room.carry[s] = { id: t.id, type: 'evolve' };
        rEvents.push({ side: s, type: 'evolve', text: `${pre}🧬 ${josa(card.name, '이/가')} 다음 라운드에 ${josa(t.name, '으로/로')} 진화한다!` });
      } else if (g.effect === 'stay') {
        if (!room.carry[s]) room.carry[s] = { id: card.id, type: 'stay' };
        rEvents.push({ side: s, type: 'stay', text: `${pre}🔁 ${josa(card.name, '이/가')} 다음 라운드에도 출전!` });
      } else if (g.effect === 'bonus') {
        const p = room.players.get(s === 'A' ? m.a : m.b);
        if (p) p.votes++;
        rEvents.push({ side: s, type: 'bonus', text: `${pre}⭐ ${card.name}: 누적 점수 +1표` });
      }
    }
  }
  r.result = { votesA: va, votesB: vb, rawA, rawB, winner, ballots, events: rEvents };
  m.history.push({ round: m.roundNo, cardA: r.cardA.name, cardB: r.cardB.name, votesA: va, votesB: vb, winner });
  const done = m.roundNo >= 3 || (!room.settings.playAll3 && (m.winsA >= 2 || m.winsB >= 2));
  setPhase(room, 'round_result', T.roundResult, done ? endMatch : nextRound);
}

function endMatch(room) {
  const m = room.match;
  let w = null;
  if (m.winsA !== m.winsB) w = m.winsA > m.winsB ? 'A' : 'B';
  else if (m.votesA !== m.votesB) w = m.votesA > m.votesB ? 'A' : 'B';   // 승수 같으면 득표로
  m.winner = w;
  const wid = w === 'A' ? m.a : w === 'B' ? m.b : null;
  if (wid && room.players.has(wid)) room.players.get(wid).matchWins++;
  setPhase(room, 'match_result', T.matchResult, nextMatch);
}

function finish(room) {
  room.match = null;
  room.round = null;
  const ranking = [...room.players.values()]
    .sort((x, y) => y.votes - x.votes || y.matchWins - x.matchWins || y.roundWins - x.roundWins)
    .map(p => ({ id: p.id, name: p.name, color: p.color, votes: p.votes, matchWins: p.matchWins, roundWins: p.roundWins }));
  room.final = { ranking };
  setPhase(room, 'final', 0);
}

function removePlayer(room, id) {
  const p = room.players.get(id);
  room.players.delete(id);
  room.order = room.order.filter(x => x !== id);
  if (room.players.size === 0) { clearTimeout(room.timer); clearRoomMusic(room); rooms.delete(room.code); return; }
  if (room.hostId === id) room.hostId = room.order[0];
  if (p) sysChat(room, `${p.name} 님이 나갔어요`);

  if (room.phase === 'lobby' || room.phase === 'final') return broadcast(room);
  if (room.players.size < MIN_PLAYERS) { sysChat(room, '인원이 부족해서 게임을 마칩니다'); return finish(room); }

  const m = room.match;
  if (m && (id === m.a || id === m.b) && room.phase !== 'match_result') {
    m.forfeit = true;
    m.winner = id === m.a ? 'B' : 'A';
    const other = id === m.a ? m.b : m.a;
    if (room.players.has(other)) room.players.get(other).matchWins++;
    return setPhase(room, 'match_result', 4000, nextMatch);
  }
  if (room.phase === 'voting' && room.round) {
    room.round.votes.delete(id);
    const ev = evaluators(room);
    if (ev.length > 0 && ev.every(e => room.round.votes.has(e))) return endRound(room);
  }
  broadcast(room);
}

/* ---------------- 소켓 ---------------- */
io.on('connection', socket => {
  let room = null;
  let lastCard = 0, lastChat = 0;
  let restoreAllowed = new Set();   // 이 접속에서 다시 올려도 되는 카드 uid
  const err = msg => socket.emit('err', msg);
  const isHost = () => room && room.hostId === socket.id;

  function join(name) {
    const usedColors = new Set([...room.players.values()].map(p => p.color));
    const color = COLORS.find(c => !usedColors.has(c)) || COLORS[0];
    const token = crypto.randomBytes(16).toString('hex');
    room.players.set(socket.id, { id: socket.id, name, color, votes: 0, matchWins: 0, roundWins: 0, token });
    room.order.push(socket.id);
    socket.join(room.code);
    socket.emit('joined', { code: room.code, you: socket.id, token });
    socket.emit('chatHistory', room.chat);
    sysChat(room, `${name} 님이 들어왔어요`);
    broadcast(room);
  }

  socket.on('createRoom', ({ name } = {}) => {
    if (room) return;
    name = cleanText(name, 12);
    if (!name) return err('닉네임을 입력해 주세요');
    room = newRoom(socket.id);
    join(name);
  });

  socket.on('joinRoom', ({ code, name } = {}) => {
    if (room) return;
    name = cleanText(name, 12);
    if (!name) return err('닉네임을 입력해 주세요');
    const r = rooms.get(String(code || '').toUpperCase().trim());
    if (!r) return err('방을 찾을 수 없어요');
    if (r.players.size >= MAX_PLAYERS) return err('방이 가득 찼어요 (최대 8명)');
    if (r.phase !== 'lobby') return err('이미 게임이 진행 중이에요');
    const names = new Set([...r.players.values()].map(p => p.name));
    let n = name, k = 2;
    while (names.has(n)) n = `${name}${k++}`;
    room = r;
    join(n);
  });

  // 카드 저장 공통 처리 (새로 만들기 / 기기 보관함에서 복원)
  function saveCard({ name, ability, image, uid, author, gimmicks, evolveOnly }, done, fail, restoring) {
    if (!room) return fail('방에 먼저 들어가 주세요');
    if (room.phase !== 'lobby') return fail('카드는 대기실에서만 만들 수 있어요');
    const n = cleanText(name, NAME_MAX);
    const ab = cleanText(ability, ABILITY_MAX, true);
    if (!n || !ab) return fail('캐릭터 이름과 능력을 모두 적어 주세요');
    uid = UID_RE.test(String(uid || '')) ? String(uid) : crypto.randomBytes(12).toString('hex');
    const r = room;
    const existing = uidMap.get(uid);
    if (existing) {                     // 이미 서버에 있으면 덱에만 넣음
      if (!r.roomCards.includes(existing.id)) { r.roomCards.push(existing.id); broadcast(r); }
      return done({ ok: true, card: publicCard(existing) });
    }
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(image || ''));
    if (!m) return fail('사진을 올려 주세요');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_IMAGE_BYTES) return fail('사진 용량이 너무 커요');
    if (!imageOk(m[1], buf)) return fail('지원하지 않는 사진 형식이에요');
    const id = crypto.randomBytes(8).toString('hex');
    const file = `${id}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    const by = restoring ? (cleanText(author, 12) || '익명') : (r.players.get(socket.id)?.name || '익명');
    fs.writeFile(path.join(IMG_DIR, file), buf, e => {
      if (e) return fail('카드를 저장하지 못했어요');
      if (uidMap.has(uid)) {             // 동시에 같은 카드가 올라온 경우
        fs.unlink(path.join(IMG_DIR, file), () => {});
        const c = uidMap.get(uid);
        if (rooms.has(r.code) && !r.roomCards.includes(c.id)) { r.roomCards.push(c.id); broadcast(r); }
        return done({ ok: true, card: publicCard(c) });
      }
      const card = { id, uid, name: n, ability: ab, img: `/img/${file}`, author: by, authorId: socket.id, createdAt: Date.now(),
        gimmicks: cleanGimmicks(gimmicks), evolveOnly: !!evolveOnly };
      addToLibrary(card);
      if (rooms.has(r.code)) { r.roomCards.push(id); broadcast(r); }
      done({ ok: true, card: publicCard(card) });
    });
  }

  socket.on('createCard', (data = {}, ack) => {
    const done = typeof ack === 'function' ? ack : () => {};
    const fail = msg => { err(msg); done({ ok: false, msg }); };
    if (Date.now() - lastCard < 2500) return fail('조금만 천천히 만들어 주세요');
    lastCard = Date.now();
    saveCard(data, done, fail, false);
  });

  // 기기 보관함 카드 목록을 받아서: 서버에 있는 건 바로 덱에 넣고, 없는 것만 다시 보내 달라고 답함
  socket.on('offerCards', ({ cards } = {}, ack) => {
    const done = typeof ack === 'function' ? ack : () => {};
    if (!room || room.phase !== 'lobby' || !Array.isArray(cards)) return done({ missing: [] });
    const missing = [];
    let added = 0;
    for (const c of cards.slice(0, 300)) {
      const uid = String(c?.uid || '');
      if (!UID_RE.test(uid)) continue;
      const ex = uidMap.get(uid);
      if (ex) {
        if (c.mine) ex.authorId = socket.id;          // 재접속해도 내 카드는 내가 뺄 수 있게
        if (!room.roomCards.includes(ex.id)) { room.roomCards.push(ex.id); added++; }
      } else { missing.push(uid); restoreAllowed.add(uid); }
    }
    if (added) broadcast(room);
    done({ missing, added });
  });

  socket.on('restoreCard', (data = {}, ack) => {
    const done = typeof ack === 'function' ? ack : () => {};
    const fail = msg => done({ ok: false, msg });
    if (!restoreAllowed.has(String(data.uid))) return fail('복원할 수 없는 카드예요');
    restoreAllowed.delete(String(data.uid));
    saveCard(data, c => { if (c.ok && data.mine) { const x = uidMap.get(data.uid); if (x) x.authorId = socket.id; } done(c); }, fail, true);
  });

  socket.on('editCard', ({ id, gimmicks, evolveOnly } = {}) => {
    if (!room || room.phase !== 'lobby') return err('대기실에서만 고칠 수 있어요');
    const c = cardMap.get(id);
    if (!c) return;
    if (!isHost() && c.authorId !== socket.id) return err('내 카드나 방장만 고칠 수 있어요');
    c.gimmicks = cleanGimmicks(gimmicks);
    c.evolveOnly = !!evolveOnly;
    saveLibrary();
    broadcast(room);
  });

  socket.on('removeCard', ({ id } = {}) => {
    if (!room || room.phase !== 'lobby') return;
    const c = cardMap.get(id);
    if (!c) return;
    if (!isHost() && c.authorId !== socket.id) return err('내 카드나 방장만 뺄 수 있어요');
    room.roomCards = room.roomCards.filter(x => x !== id);
    io.to(room.code).emit('cardRemoved', { uid: c.uid || c.id });   // 모두의 기기 보관함에서도 지움
    broadcast(room);
  });

  socket.on('settings', (s = {}) => {
    if (!isHost() || room.phase !== 'lobby') return;
    const st = room.settings;
    if (WRITE_TIMES.includes(+s.writeTime)) st.writeTime = +s.writeTime;
    if (VOTE_TIMES.includes(+s.voteTime)) st.voteTime = +s.voteTime;
    if ([1, 2, 3].includes(+s.cycles)) st.cycles = +s.cycles;
    if (typeof s.useLibrary === 'boolean') st.useLibrary = s.useLibrary;
    if (typeof s.playAll3 === 'boolean') st.playAll3 = s.playAll3;
    broadcast(room);
  });

  socket.on('start', () => {
    if (!isHost() || room.phase !== 'lobby') return;
    if (room.players.size < MIN_PLAYERS) return err(`최소 ${MIN_PLAYERS}명이 있어야 시작할 수 있어요`);
    if (!startGame(room)) return err('무작위로 뽑힐 수 있는 카드(진화 전용 제외)가 최소 2장 있어야 해요');
  });

  socket.on('draft', ({ text } = {}) => {
    if (!room || room.phase !== 'writing') return;
    const s = sideOf(room, socket.id);
    if (!s || room.round['submitted' + s]) return;
    room.round['draft' + s] = cleanText(text, ARG_MAX, true);
  });

  socket.on('submit', ({ text } = {}) => {
    if (!room || room.phase !== 'writing') return;
    const s = sideOf(room, socket.id);
    const r = room.round;
    if (!s || r['submitted' + s]) return;
    r['text' + s] = cleanText(text, ARG_MAX, true);
    r['submitted' + s] = true;
    if (r.submittedA && r.submittedB) startVoting(room);
    else broadcast(room);
  });

  socket.on('vote', ({ side } = {}) => {
    if (!room || room.phase !== 'voting') return;
    if (sideOf(room, socket.id)) return;               // 발표자는 투표 불가
    if (side !== 'A' && side !== 'B') return;
    room.round.votes.set(socket.id, side);              // 마감 전엔 바꿀 수 있음
    const ev = evaluators(room);
    if (ev.every(e => room.round.votes.has(e))) endRound(room);
    else broadcast(room);
  });

  socket.on('chat', ({ text } = {}) => {
    if (!room || Date.now() - lastChat < 600) return;
    const t = cleanText(text, 120);
    if (!t) return;
    lastChat = Date.now();
    const p = room.players.get(socket.id);
    const msg = { name: p.name, color: p.color, text: t, t: Date.now() };
    room.chat.push(msg); if (room.chat.length > 60) room.chat.shift();
    io.to(room.code).emit('chat', msg);
  });

  socket.on('backToLobby', () => {
    if (!isHost() || room.phase !== 'final') return;
    room.match = null; room.round = null; room.schedule = []; room.matchIdx = -1;
    setPhase(room, 'lobby', 0);
  });

  socket.on('disconnect', () => {
    if (room) removePlayer(room, socket.id);
    room = null;
  });
});

server.listen(PORT, () => console.log(`행복한 서버 갈드컵 서버 실행 중: http://localhost:${PORT}`));
