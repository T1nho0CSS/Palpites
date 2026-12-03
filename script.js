/* Apito Inicial (Brasileirão 2026) — HTML + CSS + JS puro, roda no GitHub Pages.
   Jogos: jogos.json (robô do GitHub) ou football-data.org. Palpites e ranking: Firebase Firestore. */
const SEASON = '2026';
const ROUNDS = 38;
const API = `https://api.football-data.org/v4/competitions/BSA/matches?season=${SEASON}`;
const FB_VER = '10.12.2';
const FB_CFG = {
  apiKey: "AIzaSyAfzn4NlzZsSs0P9fGRj9KLDAtiAIdHd18",
  authDomain: "bolaofriends.firebaseapp.com",
  projectId: "bolaofriends",
  storageBucket: "bolaofriends.firebasestorage.app",
  messagingSenderId: "952031258796",
  appId: "1:952031258796:web:6e2e200696054afe13d709"
};

/* Vagas da Libertadores 2027 pelo Brasileirão (atualizado em 30/11/2026):
   Palmeiras foi campeão da Libertadores, então a vaga dele foi repassada: 1º ao 5º vão direto à fase de grupos
   e 6º e 7º à fase preliminar (G7). Se o Grêmio, que tem vaga pela Copa do Brasil, cair para a Série B,
   a vaga volta para o Brasileirão e vira G8. Para a próxima temporada, ajuste os números abaixo. */

const VAGAS = { grupos: 5, prelim: 2, sula: 6 };
const LIBERA_VAGA_SE_CAIR = ['gremio'];

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('bra26.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bra26.' + k, JSON.stringify(v)); } catch {} }
};

const state = {
  all: store.get('games', { ts: 0, g: [] }),
  token: store.get('token', ''),
  tbl: store.get('tbl', null),        // classificação oficial (classificacao.json)
  me: store.get('me', null),          // {id, name}
  scorers: store.get('scorers', []),  // artilharia (artilharia.json)
  pendingTeam: '',
  players: {},                        // {id: {id, name, picks:{jogo:[h,a]}}}
  cloudErr: '', cloudOn: false,
  round: 0, who: '', team: store.get('team', ''), view: 'inicio', loading: false,
  grp: ''                             // grupo aberto na aba Grupos ('' = lista de todos)
};
const mine = () => state.players[state.me?.id];
const myPicks = () => mine()?.picks || {};

/* ---------- banco (Firestore) ---------- */
function realCloud() {
  let m = null;
  const load = async () => {
    if (m) return m;
    const base = `https://www.gstatic.com/firebasejs/${FB_VER}/`;
    const [a, f] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-firestore.js')]);
    m = { f, db: f.getFirestore(a.initializeApp(FB_CFG)) }; return m;
  };
  return {
    async listen(cb, err) { const { f, db } = await load();
      f.onSnapshot(f.collection(db, 'players'), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), err); },
    async get(id) { const { f, db } = await load(); const s = await f.getDoc(f.doc(db, 'players', id)); return s.exists() ? s.data() : null; },
    async create(id, data) { const { f, db } = await load(); await f.setDoc(f.doc(db, 'players', id), data); },
    async save(id, picks) { const { f, db } = await load(); await f.setDoc(f.doc(db, 'players', id), { picks }, { merge: true }); },
    async meta(id, data) { const { f, db } = await load(); await f.setDoc(f.doc(db, 'players', id), data, { merge: true }); },
    async joinGroup(id, code, name) { const { f, db } = await load(); await f.setDoc(f.doc(db, 'players', id), { groups: { [code]: name } }, { merge: true }); },
    async leaveGroup(id, code) { const { f, db } = await load(); await f.updateDoc(f.doc(db, 'players', id), { ['groups.' + code]: f.deleteField() }); }
  };
}
const cloud = globalThis.__cloud || realCloud();

function cloudMsg(e) {
  return e?.code === 'permission-denied' ? 'O banco recusou o acesso. Cole as regras na aba Rules do Firestore e publique.'
    : e?.code === 'failed-precondition' || /not.*exist|NOT_FOUND/i.test(e?.message || '') ? 'O Firestore ainda não foi criado neste projeto.'
    : 'Sem conexão com o banco: ' + (e?.message || e);
}
function startCloud() {
  cloud.listen(list => {
    state.players = Object.fromEntries(list.map(p => [p.id, { ...p, picks: p.picks || {} }]));
    const mp = state.players[state.me?.id];
    if (mp && state.me) { if (mp.team && !state.me.team) { state.me.team = mp.team; store.set('me', state.me); store.set('fav.' + state.me.id, mp.team); }
      else if (state.me.team && mp.team !== state.me.team && !state.teamSync) { state.teamSync = 1; cloud.meta?.(state.me.id, { team: state.me.team }).catch(e => toast('⚠ O time NÃO foi salvo para os outros: ' + cloudMsg(e), true)); } }
    state.cloudOn = true; state.cloudErr = ''; renderSafe();
  }, e => { state.cloudErr = cloudMsg(e); render(); })
    .catch(e => { state.cloudErr = cloudMsg(e); render(); });
}
const cloudBanner = () => state.cloudErr ? `<div class="panel" style="border-color:var(--bad)">⚠ ${esc(state.cloudErr)}</div>` : '';

const hash = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
  .map(x => x.toString(16).padStart(2, '0')).join('');
const slug = n => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);

async function login(name, pin) {
  name = name.trim().slice(0, 20); const id = slug(name);
  if (!id || !/^\d{4}$/.test(pin)) throw new Error('Digite seu nome e um PIN de 4 números.');
  const ph = await hash(id + ':' + pin), ex = await cloud.get(id);
  const lf = store.get('fav.' + id, ''), hasT = ex && ex.team !== undefined;   // hasT: a conta já tem time (ou já foi removido de propósito)
  const team = hasT ? ex.team : (lf || state.pendingTeam || '');
  if (!ex) await cloud.create(id, { name, pin: ph, picks: {}, team });
  else if (ex.pin !== ph) throw new Error('PIN errado para esse nome.');
  else if (!hasT && team) cloud.meta?.(id, { team }).catch(e => toast('⚠ O time NÃO foi salvo para os outros: ' + cloudMsg(e), true));
  state.me = { id, name: ex?.name || name, team }; store.set('me', state.me); state.pendingTeam = '';
  if (team) store.set('fav.' + id, team);   // lembra o time neste aparelho: não precisa escolher de novo
  // envia para o banco os palpites que já estavam salvos neste aparelho
  const have = ex?.picks || {}, up = {}, ids = new Set(games().map(g => g.id));
  for (const [k, v] of Object.entries(store.get('picks', {})))
    if (!have[k] && Array.isArray(v) && (!ids.size || ids.has(k))) up[k] = v;
  if (Object.keys(up).length) { await cloud.save(id, up); store.set('picks', {}); }
}

/* ---------- jogos ---------- */
const LIVE_ST = ['IN_PLAY', 'PAUSED', 'LIVE', 'EXTRA_TIME', 'PENALTY_SHOOTOUT'];
function norm(m) {
  const f = m.score?.fullTime || {};
  return {
    id: String(m.id), round: m.matchday, when: Date.parse(m.utcDate),
    home: m.homeTeam.shortName || m.homeTeam.name, away: m.awayTeam.shortName || m.awayTeam.name,
    hb: m.homeTeam.crest, ab: m.awayTeam.crest, venue: '',
    done: m.status === 'FINISHED' && f.home != null, hs: f.home ?? null, as: f.away ?? null,
    live: LIVE_ST.includes(m.status), brk: m.status === 'PAUSED', ls: f.home ?? null, la: f.away ?? null   // placar parcial (ao vivo)
  };
}
const games = () => state.all.g;
const currentRound = () => { const g = games().filter(x => !x.done && x.round);
  return g.length ? Math.min(...g.map(x => x.round)) : ROUNDS; };

async function fetchGames() {
  let list = null;
  try { const r = await fetch('jogos.json?' + Date.now()); if (r.ok) list = (await r.json()).matches; } catch {}
  if (!list && state.token) {
    let r;
    try { r = await fetch(API, { headers: { 'X-Auth-Token': state.token } }); }
    catch { throw new Error('Sem conexão ou o navegador bloqueou o pedido (CORS).'); }
    if (r.status === 401 || r.status === 403) throw new Error('Chave inválida ou sem acesso à Série A.');
    if (r.status === 429) throw new Error('Limite de pedidos atingido. Espere 1 minuto e tente de novo.');
    if (!r.ok) throw new Error('Erro ' + r.status + ' ao buscar os jogos.');
    list = (await r.json()).matches;
  }
  if (!list) return false;
  state.all = { ts: Date.now(), g: list.map(norm) }; store.set('games', state.all);
  await fetchTable();
  return true;
}
async function fetchTable() {
  try {
    const r = await fetch('classificacao.json?' + Date.now()); if (!r.ok) throw 0;
    const j = await r.json(), t = (j.standings || []).find(x => x.type === 'TOTAL') || j.standings?.[0];
    const rows = (t?.table || []).map(x => ({ pos: x.position, name: x.team.shortName || x.team.name, crest: x.team.crest,
      j: x.playedGames, v: x.won, e: x.draw, d: x.lost, gp: x.goalsFor, gc: x.goalsAgainst, sg: x.goalDifference, pts: x.points }));
    if (rows.length) { state.tbl = rows; store.set('tbl', rows); }
  } catch {}
}
async function fetchScorers() {
  let list = null;
  try { const r = await fetch('artilharia.json?' + Date.now()); if (r.ok) { const j = await r.json(); list = Array.isArray(j) ? j : j.scorers; } } catch {}
  if (!list && state.token) {
    try { const r = await fetch(API.replace('/matches?', '/scorers?limit=30&'), { headers: { 'X-Auth-Token': state.token } }); if (r.ok) list = (await r.json()).scorers; } catch {}
  }
  if (!list?.length) return false;
  state.scorers = list.map(x => ({ name: x.player?.name || '', team: x.team?.shortName || x.team?.name || '', crest: x.team?.crest || '',
    played: x.playedMatches ?? null, goals: x.goals ?? 0, assists: x.assists ?? 0, pens: x.penalties ?? 0 }));
  store.set('scorers', state.scorers); return true;
}
function computeTable() { // plano B: calcula pelos resultados quando não há classificacao.json
  const m = new Map();
  const row = (n, c) => { if (!m.has(n)) m.set(n, { name: n, crest: c, j: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0, pts: 0 }); return m.get(n); };
  games().forEach(g => {
    const h = row(g.home, g.hb), a = row(g.away, g.ab); if (!g.done) return;
    h.j++; a.j++; h.gp += g.hs; h.gc += g.as; a.gp += g.as; a.gc += g.hs;
    if (g.hs > g.as) { h.v++; h.pts += 3; a.d++; } else if (g.hs < g.as) { a.v++; a.pts += 3; h.d++; } else { h.e++; a.e++; h.pts++; a.pts++; }
  });
  return [...m.values()].map(r => ({ ...r, sg: r.gp - r.gc }))
    .sort((x, y) => y.pts - x.pts || y.v - x.v || y.sg - x.sg || y.gp - x.gp || x.name.localeCompare(y.name, 'pt'))
    .map((r, i) => ({ ...r, pos: i + 1 }));
}
async function bootstrap(force) {
  if (state.loading) return;
  if (games().length && !state.round) state.round = currentRound();
  if (!force && games().length && Date.now() - state.all.ts < 10 * 60e3) { setStatus(''); fetchScorers().then(ok => ok && renderSafe()); return render(); }
  state.loading = true; setStatus('Carregando jogos…');
  try {
    const ok = await fetchGames(); await fetchScorers();
    if (ok) { state.round = state.round || currentRound();
      setStatus(`Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} <button onclick="bootstrap(true)">Atualizar</button>`); }
    else setStatus('');
  } catch (err) { setStatus(esc(err.message) + ' <button onclick="bootstrap(true)">Tentar de novo</button>'); }
  state.loading = false; play(); render();
}
window.bootstrap = bootstrap;
function setStatus(h) { $('#status').innerHTML = h; }
function tokenPanel() {
  return `<div class="panel"><label for="tok">Chave da API football-data.org (grátis)</label>
    <input type="text" id="tok" placeholder="Cole sua chave aqui" value="${esc(state.token)}" autocomplete="off">
    <p style="color:var(--mute);font-size:14px;margin:10px 0 0">Só é necessária se o site não estiver recebendo o arquivo jogos.json do GitHub.</p>
    <div class="acts"><button class="btn" id="savetok">Salvar chave e carregar jogos</button></div></div>`;
}

/* ---------- pontuação ---------- */
const sign = (a, b) => Math.sign(a - b);
function points(pick, g) {
  if (!pick || !g.done) return null;
  if (pick[0] === g.hs && pick[1] === g.as) return 3;
  return sign(pick[0], pick[1]) === sign(g.hs, g.as) ? 1 : 0;
}
const total = picks => games().reduce((s, g) => s + (points(picks[g.id], g) || 0), 0);
function stats(picks) {
  let ex = 0, win = 0, miss = 0;
  games().forEach(g => { const p = points(picks[g.id], g); if (p === 3) ex++; else if (p === 1) win++; else if (p === 0) miss++; });
  return { ex, win, miss };
}

/* ---------- UI ---------- */
const fmt = ms => new Date(ms).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const badge = (u, c = '') => u ? `<img ${c ? `class="${c}" ` : ''}src="${esc(u)}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">` : '';

function groupPicks(g) {   // palpites dos outros só aparecem depois que o jogo termina
  const all = Object.values(state.players).filter(p => p.picks[g.id]);
  if (!all.length) return '';
  if (!g.done) return `<p class="amigos lock">🔒 ${all.length} ${all.length === 1 ? 'palpite' : 'palpites'} — os palpites dos outros aparecem quando o jogo terminar.</p>`;
  all.sort((a, b) => (b.id === state.me?.id) - (a.id === state.me?.id));
  return `<details class="amigos"><summary>Palpites da galera (${all.length})</summary><ul>${all.map(p => {
    const pt = points(p.picks[g.id], g);
    return `<li><span class="tn">${teamBadge(p)}${esc(p.name)}${p.id === state.me?.id ? ' (você)' : ''}</span><b>${esc(p.picks[g.id][0])} × ${esc(p.picks[g.id][1])}</b>${pt === null ? '<span></span>' : `<span class="pts p${pt}">+${pt}</span>`}</li>`; }).join('')}</ul></details>`;
}
const verdict = pt => pt === 3 ? '<span class="vd v3">✓ Cravou</span>' : pt === 1 ? '<span class="vd v1">✓ Acertou o vencedor</span>' : pt === 0 ? '<span class="vd v0">✗ Errou</span>' : '<span class="vd vw">⏳ Aguardando</span>';
function picksPanel(r) {
  const own = r.id === state.me?.id;
  const all = games().filter(g => r.picks[g.id]), hidden = own ? 0 : all.filter(g => !g.done).length;
  const list = all.filter(g => own || g.done).sort((a, b) => (a.done - b.done) || (a.done ? b.when - a.when : a.when - b.when));
  const st = stats(r.picks), pts = ptsOf(r);
  const sum = `<div class="psum"><span><b>${pts}</b> pts</span><span><b>${st.ex}</b> cravadas</span><span><b>${st.win}</b> vencedor</span><span><b>${st.miss}</b> erros</span></div>`;
  return `<div class="panel"><h3 style="margin:0 0 8px" class="tn">${teamBadge(r)}Palpites de ${esc(r.name)}${own ? ' (você)' : ''}</h3>${sum}${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Jogo</th><th class="n">Palpite</th><th class="n">Real</th><th>Resultado</th><th class="n">Pts</th></tr></thead><tbody>${list.map(g => {
    const p = r.picks[g.id], pt = points(p, g);
    return `<tr><td><span class="tn">${badge(g.hb, 'mini')}${esc(g.home)}</span> × <span class="tn">${esc(g.away)}${badge(g.ab, 'mini')}</span><br><small style="color:var(--mute)">Rodada ${g.round}</small></td><td class="n">${esc(p[0])} × ${esc(p[1])}</td><td class="n">${g.done ? g.hs + ' × ' + g.as : '—'}</td><td>${verdict(pt)}</td><td class="n">${pt === null ? '…' : '+' + pt}</td></tr>`; }).join('')}</tbody></table></div>` : `<div class="empty">${hidden ? 'Nenhum jogo dessa pessoa terminou ainda.' : 'Essa pessoa ainda não tem palpites.'}</div>`}${hidden ? `<p class="lock" style="margin:10px 0 0">🔒 ${hidden} ${hidden === 1 ? 'palpite escondido' : 'palpites escondidos'} até o jogo terminar.</p>` : ''}</div>`;
}

const left = w => { const m = Math.max(0, Math.round((w - Date.now()) / 6e4)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
  return d ? `fecha em ${d}d ${h}h` : h ? `fecha em ${h}h ${m % 60}min` : `fecha em ${m}min`; };
setInterval(() => document.querySelectorAll('.cd').forEach(e => { const w = +e.dataset.when; if (w <= Date.now()) renderSafe(); else e.textContent = left(w); }), 3e4);
/* placar ao vivo: enquanto há jogo rolando, busca o jogos.json de novo a cada 60s (o atraso depende do robô/API) */
async function liveTick() {
  if (state.loading || state.liveBusy) return;
  const now = Date.now();
  if (!games().some(g => !g.done && g.when <= now && now - g.when < 4 * 36e5)) return;
  state.liveBusy = 1;
  try {
    if (await fetchGames()) {
      if (games().some(g => g.live)) setStatus(`🔴 Placar ao vivo · atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} <small>(pode ter alguns minutos de atraso)</small>`);
      renderSafe();
    }
  } catch {}
  state.liveBusy = 0;
}
setInterval(liveTick, 6e4);
document.addEventListener('visibilitychange', () => { if (!document.hidden) liveTick(); });
const skel = () => '<div class="grid">' + Array.from({ length: 6 }, (_, i) => `<div class="game sk" style="--i:${i}"><div class="sk-l"></div><div class="sk-b"></div></div>`).join('') + '</div>';
const play = d => { const m = $('main'); m.dataset.dir = d || ''; m.classList.remove('anim'); void m.offsetWidth; m.classList.add('anim');
  clearTimeout(play.t); play.t = setTimeout(() => m.classList.remove('anim'), 900); };
function setPts() { const pm = $('#pts-me'), tx = (mine() ? ptsOf(mine()) : 0) + ' pts';
  if (pm.textContent !== tx) { pm.textContent = tx; pm.classList.remove('bump'); void pm.offsetWidth; pm.classList.add('bump'); } }
const crest = u => u ? `<div class="crest">${badge(u)}</div>` : '';
function card(g, i = 0) {
  const locked = Date.now() >= g.when, p = myPicks()[g.id], pts = points(p, g);
  const dec = g.done && g.hs !== g.as, hw = dec ? (g.hs > g.as ? 'w' : 'l') : '', aw = dec ? (g.hs > g.as ? 'l' : 'w') : '';
  const hr = new Date(g.when).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const lv = !g.done && g.live && g.ls != null, lpts = lv && p ? points(p, { done: true, hs: g.ls, as: g.la }) : null;
  const st = g.done ? '<span class="st">Encerrado</span>' : lv ? `<span class="st live"><i class="dot"></i>${g.brk ? 'Intervalo' : 'Ao vivo'}</span>` : locked ? '<span class="st live"><i class="dot"></i>Em andamento</span>' : '';
  const mid = lv ? `<div class="score real livesc">${g.ls} <small>×</small> ${g.la}</div>` : g.done ? `<div class="score real">${g.hs} <small>×</small> ${g.as}</div>`
    : `<div class="score">
        <input type="number" inputmode="numeric" min="0" max="30" data-h="${g.id}" value="${p ? p[0] : ''}" ${locked ? 'disabled' : ''} aria-label="Gols ${esc(g.home)}">
        <span>×</span>
        <input type="number" inputmode="numeric" min="0" max="30" data-a="${g.id}" value="${p ? p[1] : ''}" ${locked ? 'disabled' : ''} aria-label="Gols ${esc(g.away)}">
      </div>`;
  let foot;
  if (lv) foot = `<span>Seu palpite: ${p ? p[0] + ' × ' + p[1] : '—'}</span><span class="pts p${lpts ?? 0}">${p ? 'Agora: ' + (lpts === 3 ? '🎯 ' : '') + '+' + lpts + ' pt' + (lpts === 1 ? '' : 's') : 'sem palpite'}</span>`;
  else if (g.done) foot = `<span>Seu palpite: ${p ? p[0] + ' × ' + p[1] : '—'}</span><span class="pts p${pts ?? 0}">${p ? (pts === 3 ? '🎯 ' : '') + '+' + pts + ' pt' + (pts === 1 ? '' : 's') : 'sem palpite'}</span>`;
  else if (locked) foot = `<span>Palpites fechados${p ? ` · seu palpite ${p[0]} × ${p[1]}` : ''}</span>`;
  else foot = `<span>${p ? 'Palpite salvo' : 'Sem palpite'} · <em class="cd" data-when="${g.when}">${left(g.when)}</em></span><button class="btn ${p ? 'ghost' : ''}" data-save="${g.id}">${p ? 'Atualizar' : 'Salvar palpite'}</button>`;
  return `<article class="game ${g.done ? 'done' : locked ? 'live' : ''} ${g.done && pts === 3 ? 'hit3' : ''}" style="--i:${Math.min(i, 14)}">
    <div class="meta"><span class="l"><b class="hr">${hr}</b>${st}</span><span class="ven">${esc(g.venue || '')}</span></div>
    <div class="row"><div class="tm ${hw}">${crest(g.hb)}<span>${esc(g.home)}</span></div>${mid}<div class="tm away ${aw}">${crest(g.ab)}<span>${esc(g.away)}</span></div></div>
    <div class="foot">${foot}</div>${groupPicks(g)}</article>`;
}

function renderJogos() {
  if (!games().length) { $('#v-jogos').innerHTML = state.loading ? skel() : tokenPanel(); return; }
  const list = games().filter(g => g.round === state.round).sort((a, b) => a.when - b.when);
  const dk = ms => new Date(ms).toDateString(), dl = ms => { const t = new Date(ms).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
  const days = []; list.forEach(g => { const k = dk(g.when); let d = days[days.length - 1]; if (!d || d.k !== k) days.push(d = { k, w: g.when, l: [] }); d.l.push(g); });
  let n = 0;
  const body = days.map(d => `<h4 class="dia">${dl(d.w)}${dk(Date.now()) === d.k ? '<em>hoje</em>' : ''}<small>${d.l.length} ${d.l.length === 1 ? 'jogo' : 'jogos'}</small></h4><div class="grid">${d.l.map(g => card(g, n++)).join('')}</div>`).join('');
  const fin = list.filter(g => g.done).length;
  const prog = list.length ? `<div class="rprog" aria-hidden="true"><i style="--w:${fin / list.length}"></i></div><small class="rtxt">${fin} de ${list.length} jogos encerrados</small>` : '';
  const need = !state.me ? `<div class="panel">Entre no bolão para salvar seus palpites. <button class="btn" data-view="ranking" style="margin-left:8px">Entrar</button></div>` : '';
  $('#v-jogos').innerHTML = cloudBanner() + need + `<div class="bar">
    <button class="nav" data-r="-1" ${state.round <= 1 ? 'disabled' : ''} aria-label="Rodada anterior">‹</button>
    <select id="rsel" aria-label="Escolher rodada">${Array.from({ length: ROUNDS }, (_, i) => i + 1).map(n =>
      `<option value="${n}" ${n === state.round ? 'selected' : ''}>Rodada ${n}${n === currentRound() ? ' (atual)' : ''}</option>`).join('')}</select>
    <button class="nav" data-r="1" ${state.round >= ROUNDS ? 'disabled' : ''} aria-label="Próxima rodada">›</button></div>
    ${prog}${list.length ? body : '<div class="empty">Sem jogos nesta rodada.</div>'}`;
}

function teams() {
  const m = new Map();
  games().forEach(g => { m.set(g.home, g.hb); m.set(g.away, g.ab); });
  return [...m].sort((a, b) => a[0].localeCompare(b[0], 'pt'));
}
function formDots(name, n = 5) {
  const r = games().filter(g => g.done && (g.home === name || g.away === name)).sort((x, y) => y.when - x.when).slice(0, n).reverse();
  return `<span class="form" aria-label="Últimos resultados">${r.map((g, i) => { const h = g.home === name, gf = h ? g.hs : g.as, ga = h ? g.as : g.hs, k = gf > ga ? 'w' : gf < ga ? 'l' : 'd';
    return `<i class="f-${k}" style="--i:${i}" title="${esc(g.home)} ${g.hs} × ${g.as} ${esc(g.away)}">${k === 'w' ? 'V' : k === 'l' ? 'D' : 'E'}</i>`; }).join('')}</span>`;
}
function renderTimes() {
  const ts = teams();
  if (!ts.length) { $('#v-times').innerHTML = '<div class="empty">Carregando times…</div>'; return; }
  if (!state.team || !ts.some(t => t[0] === state.team)) state.team = ts[0][0];
  const mineG = games().filter(g => g.home === state.team || g.away === state.team).sort((a, b) => a.when - b.when);
  const next = mineG.filter(g => !g.done), past = mineG.filter(g => g.done).reverse().slice(0, 5);
  const crest = ts.find(t => t[0] === state.team)[1], rows = state.tbl?.length ? state.tbl : computeTable(), tr = rows.find(r => r.name === state.team);
  $('#v-times').innerHTML = `<div class="tpick" id="tpick">
    <button class="tsel" data-tmenu aria-expanded="false" aria-label="Escolher time"><span class="burger"><i></i><i></i><i></i></span>${badge(crest, 'mini')}<b>${esc(state.team)}</b><small>Trocar time</small></button>
    <div class="tmenu"><div class="tmenu-in"><div class="tgrid">${ts.map(([n, b], i) =>
      `<button class="tile ${n === state.team ? 'on' : ''}" style="--i:${i}" data-team="${esc(n)}">${badge(b)}<span>${esc(n)}</span></button>`).join('')}</div></div></div></div>
    <section class="thead">${badge(crest, 'big')}<div><h3>${esc(state.team)}</h3><p>${esc(ufLabel(uf(state.team)))}</p>${formDots(state.team)}</div>
      ${tr ? `<div class="tstats"><b>${tr.pos}º</b><small>${tr.pts} pts · ${tr.v}V ${tr.e}E ${tr.d}D</small></div>` : ''}</section>
    <h3>Próximos jogos do ${esc(state.team)}</h3>
    ${next.length ? `<div class="grid">${next.map(card).join('')}</div>` : '<div class="empty">Sem jogos futuros carregados.</div>'}
    ${past.length ? `<h3>Últimos resultados</h3><div class="grid">${past.map(card).join('')}</div>` : ''}`;
}

const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function zoneInfo(rows) {
  const z4 = rows.length - 3;
  const extra = rows.some(r => r.pos >= z4 && LIBERA_VAGA_SE_CAIR.some(k => plain(r.name).includes(k))) ? 1 : 0;
  const g = VAGAS.grupos, p = VAGAS.prelim + extra;
  return { extra, g, p, cond: pos => extra && (pos === g + p || pos === g + p + VAGAS.sula), zone: pos => pos >= z4 ? 'z4' : pos <= g ? 'lib' : pos <= g + p ? 'pre' : pos <= g + p + VAGAS.sula ? 'sul' : '' };
}
function renderClass() {
  const official = state.tbl?.length > 0, rows = official ? state.tbl : computeTable();
  if (!rows.length) { $('#v-class').innerHTML = '<div class="empty">Carregando classificação…</div>'; return; }
  const zi = zoneInfo(rows), next = {}; // próximo jogo de cada time
  games().filter(g => !g.done).sort((a, b) => a.when - b.when).forEach(g => {
    if (!next[g.home]) next[g.home] = { away: false, opp: g.away, ob: g.ab };
    if (!next[g.away]) next[g.away] = { away: true, opp: g.home, ob: g.hb };
  });
  $('#v-class').innerHTML = `<div class="panel" style="padding:6px 8px"><div style="overflow-x:auto"><table class="cls"><thead><tr>
    <th class="n">#</th><th>Time</th><th class="n">Pts</th><th class="n">J</th><th class="n">V</th><th class="n">E</th><th class="n">D</th><th class="n hide-s">GP</th><th class="n hide-s">GC</th><th class="n">SG</th><th class="hide-s">Últ. 5</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="z-${zi.zone(r.pos)}" style="--i:${Math.min(r.pos - 1, 20)}"><td class="n pos">${r.pos}${zi.cond(r.pos) ? '*' : ''}</td><td><span class="tn">${badge(r.crest, 'mini')}${esc(r.name)}${next[r.name]?.away ? `<span class="fora" title="Próximo jogo fora de casa, contra ${esc(next[r.name].opp)}">FORA ${badge(next[r.name].ob, 'mini')}</span>` : ''}</span></td>
    <td class="n big">${r.pts}</td><td class="n">${r.j}</td><td class="n">${r.v}</td><td class="n">${r.e}</td><td class="n">${r.d}</td><td class="n hide-s">${r.gp}</td><td class="n hide-s">${r.gc}</td><td class="n">${r.sg > 0 ? '+' : ''}${r.sg}</td><td class="hide-s">${formDots(r.name)}</td></tr>`).join('')}
    </tbody></table></div></div>
    <ul class="legend"><li><i class="k-lib"></i>Libertadores (fase de grupos)</li><li><i class="k-pre"></i>Libertadores (fase preliminar)</li><li><i class="k-sul"></i>Sul-Americana</li><li><i class="k-z4"></i>Rebaixamento</li></ul>
    <p style="color:var(--mute);font-size:13px;margin:0 0 6px"><b>Libertadores 2027: G${zi.g + zi.p}.</b> Do 1º ao ${zi.g}º vão direto à fase de grupos e do ${zi.g + 1}º ao ${zi.g + zi.p}º à fase preliminar. A Sul-Americana vem logo depois (${zi.g + zi.p + 1}º ao ${zi.g + zi.p + VAGAS.sula}º).</p>
    ${zi.extra ? `<p style="color:var(--mute);font-size:13px;margin:0 0 6px">* Só vale se o Grêmio for rebaixado (a vaga dele pela Copa do Brasil passa ao Brasileirão). Se ele escapar, volta a ser G${zi.g + zi.p - 1}: Libertadores até o ${zi.g + zi.p - 1}º e Sul-Americana do ${zi.g + zi.p}º ao ${zi.g + zi.p + VAGAS.sula - 1}º.</p>` : ''}
    <p style="color:var(--mute);font-size:13px;margin:0 0 6px"><span class="fora">FORA</span> = o próximo jogo do time é fora de casa (o escudo é do adversário).</p>
    <p style="color:var(--mute);font-size:13px;margin:0">As vagas ainda podem mudar com a Copa do Brasil. ${official ? 'Fonte: football-data.org.' : 'Tabela calculada pelos resultados dos jogos.'}</p>`;
}

const ptsOf = p => total(p.picks);

/* ---------- artilharia ---------- */
function countUp(root = document) {
  const anim = $('main').classList.contains('anim');
  root.querySelectorAll('.cnt').forEach(el => { const to = +el.dataset.to; if (!anim || !to) return el.textContent = to;
    const t0 = performance.now(), step = t => { const k = Math.min(1, (t - t0) / 900); el.textContent = Math.round(to * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step); });
}
function renderArt() {
  const box = $('#v-art'), L = state.scorers;
  if (!L.length) { box.innerHTML = `<div class="empty">Artilharia ainda não carregada.<br><small style="color:var(--mute)">O site procura o arquivo <b>artilharia.json</b> (gerado pelo robô do GitHub) ou usa a chave da API, se você tiver salvado uma na aba Jogos.</small></div>`; return; }
  const mx = Math.max(...L.map(x => x.goals)) || 1, fav = favTeam()?.[0], pos = x => L.findIndex(y => y.goals === x.goals) + 1;
  const pod = [1, 0, 2].filter(i => L[i]).map(i => { const x = L[i];
    return `<div class="pod pod${i + 1}" style="--i:${i}"><span class="pm">${['🥇', '🥈', '🥉'][i]}</span>${badge(x.crest, 'big')}<b>${esc(x.name)}</b><small>${esc(x.team)}</small><strong class="cnt" data-to="${x.goals}">0</strong><span>gols</span></div>`; }).join('');
  const rest = L.slice(3);
  box.innerHTML = `<div class="podium">${pod}</div>
    ${rest.length ? `<div class="panel" style="padding:6px 10px"><ul class="alist">${rest.map((x, i) => `<li class="arow ${x.team === fav ? 'fav' : ''}" style="--i:${Math.min(i, 20)};--w:${(x.goals / mx).toFixed(3)}">
      <span class="rk">${pos(x)}</span>${badge(x.crest, 'mini')}<div class="an"><b>${esc(x.name)}</b><small>${esc(x.team)}${x.played != null ? ' · ' + x.played + ' jogos' : ''}</small><div class="abar"><i></i></div></div>
      <div class="ag"><b>${x.goals}</b><small>${x.assists} ast · ${x.pens} pên</small></div></li>`).join('')}</ul></div>` : ''}
    <p style="color:var(--mute);font-size:13px;margin:6px 0 0">Fonte: football-data.org.</p>`;
  countUp(box);
}

function loginPanel() {
  if (state.me) return `<div class="panel">Você está como <b>${esc(state.me.name)}</b>.<label style="margin-top:10px">Seu time do coração</label>${favSelect('Escolher meu time ♥')}
    <div class="acts"><button class="btn ghost" id="logout">Sair</button></div></div>`;
  return `<div class="panel"><label for="nm">Seu nome</label>
    <input type="text" id="nm" maxlength="20" placeholder="Ex.: Carlos" autocomplete="off">
    <label for="pin" style="margin-top:10px">PIN de 4 números (invente um e não esqueça)</label>
    <input type="password" id="pin" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off">
    <label style="margin-top:10px">Seu time do coração (aparece ao lado do seu nome no ranking)</label>${favSelect('Escolher meu time ♥')}
    <p style="color:var(--mute);font-size:14px;margin:10px 0 0">Primeira vez? Digite um nome e um PIN para criar sua conta. Para voltar de outro aparelho, use os mesmos.</p>
    <div class="acts"><button class="btn" id="login">Entrar</button></div>
    <p id="lerr" style="color:var(--bad);margin:8px 0 0"></p></div>`;
}
/* ---------- grupos ---------- */
const GA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sem letras/números que se confundem (0/O, 1/I)
const newCode = () => Array.from({ length: 5 }, () => GA[Math.floor(Math.random() * GA.length)]).join('');
const inGroup = (p, code) => !!p.groups?.[code];
const myGroups = () => Object.entries(mine()?.groups || {}).map(([code, name]) => ({ code, name }));
function allGroups() {   // todos os grupos de todos os jogadores
  const m = {};
  Object.values(state.players).forEach(p => Object.entries(p.groups || {}).forEach(([code, name]) => { (m[code] ||= { code, name, list: [] }).list.push(p); }));
  return Object.values(m).map(g => { const rows = g.list.map(p => ({ ...p, pts: ptsOf(p), ...stats(p.picks) }))
      .sort((a, b) => b.pts - a.pts || b.ex - a.ex || a.name.localeCompare(b.name)); return { ...g, rows, pts: rows.reduce((s, r) => s + r.pts, 0) }; })
    .sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name, 'pt'));
}
const groupName = code => { for (const p of Object.values(state.players)) if (p.groups?.[code]) return p.groups[code]; return ''; };
const setGrp = c => { state.grp = c || ''; };
const inviteText = c => `Entra no meu grupo "${groupName(c)}" no Apito Inicial! Código: ${c}\n${location.href.split('#')[0]}`;
const groupErr = e => { console.error('grupo:', e);
  return e?.code === 'permission-denied' ? 'O banco recusou salvar o grupo: as regras do Firestore não liberam o campo "groups". Abra Firestore > Regras e inclua "groups" nos campos permitidos do jogador.'
    : e?.code ? cloudMsg(e) + ' (' + e.code + ')' : (e?.message || String(e)); };
async function createGroup(name) {
  name = name.trim().slice(0, 24); if (!name) throw new Error('Dê um nome para o grupo.');
  if (myGroups().length >= 10) throw new Error('Você já está em 10 grupos.');
  let code, n = 0; do { code = newCode(); } while (groupName(code) && ++n < 20);
  await cloud.joinGroup(state.me.id, code, name);
  const p = mine(); if (p) (p.groups ||= {})[code] = name;
  setGrp(code);
}
async function joinGroup(code) {
  code = code.trim().toUpperCase(); if (!/^[A-Z0-9]{5}$/.test(code)) throw new Error('O código tem 5 letras/números.');
  const name = groupName(code); if (!name) throw new Error('Não achei nenhum grupo com esse código.');
  if (mine()?.groups?.[code]) { setGrp(code); return; }
  if (myGroups().length >= 10) throw new Error('Você já está em 10 grupos.');
  await cloud.joinGroup(state.me.id, code, name);
  const p = mine(); if (p) (p.groups ||= {})[code] = name;
  setGrp(code);
}
function groupForm() {
  if (!state.me) return `<div class="panel">Entre no bolão para criar ou entrar em grupos. <button class="btn" data-view="ranking" style="margin-left:8px">Entrar</button></div>`;
  return `<div class="panel"><details class="gnew"${myGroups().length ? '' : ' open'}><summary>➕ Criar ou entrar em um grupo</summary>
    <label for="gnm">Criar grupo novo (dê um nome)</label>
    <div class="grow"><input type="text" id="gnm" maxlength="24" placeholder="Ex.: Família, Trabalho, Faculdade" autocomplete="off"><button class="btn" id="gcreate">Criar</button></div>
    <label for="gcd" style="margin-top:10px">Tem um código? Entre em um grupo</label>
    <div class="grow"><input type="text" id="gcd" maxlength="5" placeholder="Ex.: K7P2X" autocomplete="off" autocapitalize="characters"><button class="btn" id="gjoin">Entrar</button></div>
    <p id="gerr" style="color:var(--bad);margin:8px 0 0"></p></details></div>`;
}
function renderGrupos() {
  const gs = allGroups(), sel = gs.find(g => g.code === state.grp), me = state.me?.id;
  let body;
  if (sel) {
    const mem = sel.rows.some(r => r.id === me), who = sel.rows.find(r => r.id === state.who);
    body = `<div class="panel"><div class="ghead"><button class="btn ghost" data-grp="">← Todos os grupos</button>
      <h2 class="gtitle">${esc(sel.name)}</h2></div>
      <div class="ginfo"><span>Código: <b class="gcode">${esc(sel.code)}</b> · ${sel.rows.length} ${sel.rows.length === 1 ? 'membro' : 'membros'}</span>
      <span class="acts" style="margin:0"><button class="btn ghost" data-gcopy="${esc(sel.code)}">Copiar convite</button>
      <a class="btn" href="https://wa.me/?text=${encodeURIComponent(inviteText(sel.code))}" target="_blank" rel="noopener">WhatsApp</a>
      ${state.me ? (mem ? `<button class="btn ghost" data-gleave="${esc(sel.code)}">Sair do grupo</button>` : `<button class="btn" data-gjoin="${esc(sel.code)}">Entrar no grupo</button>`) : ''}</span></div>
      <div style="overflow-x:auto"><table><thead><tr><th>#</th><th>Nome</th><th class="n">Cravadas</th><th class="n">Vencedor</th><th class="n">Erros</th><th class="n">Pts</th></tr></thead><tbody>
      ${sel.rows.map((r, i) => `<tr class="${r.id === me ? 'me' : ''}"><td class="rkp">${['🥇', '🥈', '🥉'][i] || i + 1}</td><td><span class="tn">${teamBadge(r)}<span class="rn"><button class="lnk" data-who="${esc(r.id)}" title="Ver palpites">${esc(r.name)}</button>${teamOf(r) ? `<small class="rt">${esc(teamOf(r))}</small>` : ''}</span></span></td><td class="n">${r.ex}</td><td class="n">${r.win}</td><td class="n">${r.miss}</td><td class="n big">${r.pts}</td></tr>`).join('')}
      </tbody></table></div></div>
      <p style="color:var(--mute);font-size:14px">Toque no nome de alguém para ver os palpites. Os palpites dos outros só aparecem depois que o jogo termina.</p>${who ? picksPanel(who) : ''}`;
  } else {
    body = gs.length ? `<div class="ggrid">${gs.map((g, i) => { const mem = g.rows.some(r => r.id === me), top = g.rows[0];
      return `<article class="gcard ${mem ? 'mem' : ''}" style="--i:${Math.min(i, 12)}"><div class="gc-top"><h3>${esc(g.name)}</h3>${mem ? '<span class="gbadge">Você está</span>' : ''}</div>
        <p class="gc-sub">${g.rows.length} ${g.rows.length === 1 ? 'membro' : 'membros'} · código <b>${esc(g.code)}</b></p>
        <p class="gc-lead">${top && top.pts ? `👑 ${esc(top.name)} lidera com ${top.pts} pts` : 'Ninguém pontuou ainda'}</p>
        <div class="acts" style="margin-top:10px"><button class="btn" data-grp="${esc(g.code)}">Ver grupo</button>${state.me && !mem ? `<button class="btn ghost" data-gjoin="${esc(g.code)}">Entrar</button>` : ''}</div></article>`; }).join('')}</div>`
      : `<div class="empty">${state.cloudOn ? 'Ainda não existe nenhum grupo. Crie o primeiro!' : 'Conectando ao banco…'}</div>`;
  }
  $('#v-grupos').innerHTML = cloudBanner() + (sel ? '' : groupForm()) + body;
}

function renderRanking() {
  const rows = Object.values(state.players).map(p => ({ ...p, pts: ptsOf(p), ...stats(p.picks) }))
    .sort((a, b) => b.pts - a.pts || b.ex - a.ex || a.name.localeCompare(b.name));
  const sel = rows.find(r => r.id === state.who);
  $('#v-ranking').innerHTML = cloudBanner() + loginPanel() + `
  <div class="panel" style="overflow-x:auto">${rows.length ? `<table><thead><tr><th>#</th><th>Nome</th><th class="n">Cravadas</th><th class="n">Vencedor</th><th class="n">Pts</th></tr></thead><tbody>
  ${rows.map((r, i) => `<tr class="${r.id === state.me?.id ? 'me' : ''}" style="--i:${i}"><td class="rkp">${['🥇', '🥈', '🥉'][i] || i + 1}</td><td><span class="tn">${teamBadge(r)}<span class="rn"><button class="lnk" data-who="${esc(r.id)}" title="Ver palpites">${esc(r.name)}</button>${teamOf(r) ? `<small class="rt">${esc(teamOf(r))}</small>` : ''}</span></span></td><td class="n">${r.ex}</td><td class="n">${r.win}</td><td class="n big">${r.pts}</td></tr>`).join('')}
  </tbody></table>` : `<div class="empty">${state.cloudOn ? 'Ninguém entrou ainda. Seja o primeiro!' : 'Conectando ao banco…'}</div>`}</div>
  <p style="color:var(--mute);font-size:14px">Toque no nome de alguém para ver os palpites dessa pessoa. Os palpites dos outros só aparecem depois que o jogo termina.</p>${sel ? picksPanel(sel) : ''}`;
}

/* ---------- time do coração ---------- */
const UFN = { RJ: 'Rio de Janeiro', SP: 'São Paulo', MG: 'Minas Gerais', RS: 'Rio Grande do Sul', BA: 'Bahia', CE: 'Ceará', PE: 'Pernambuco',
  PR: 'Paraná', SC: 'Santa Catarina', PA: 'Pará', GO: 'Goiás', MT: 'Mato Grosso', DF: 'Distrito Federal', ES: 'Espírito Santo' };
const TEAM_UF = [['flamengo', 'RJ'], ['fluminense', 'RJ'], ['botafogo', 'RJ'], ['vasco', 'RJ'], ['palmeiras', 'SP'], ['corinthians', 'SP'],
  ['sao paulo', 'SP'], ['santos', 'SP'], ['bragantino', 'SP'], ['mirassol', 'SP'], ['ponte preta', 'SP'], ['guarani', 'SP'], ['novorizontino', 'SP'],
  ['cruzeiro', 'MG'], ['america', 'MG'], ['mineiro', 'MG'], ['gremio', 'RS'], ['internacional', 'RS'], ['juventude', 'RS'], ['bahia', 'BA'],
  ['vitoria', 'BA'], ['ceara', 'CE'], ['fortaleza', 'CE'], ['sport', 'PE'], ['nautico', 'PE'], ['santa cruz', 'PE'], ['coritiba', 'PR'],
  ['parana', 'PR'], ['chapecoense', 'SC'], ['criciuma', 'SC'], ['avai', 'SC'], ['figueirense', 'SC'], ['remo', 'PA'], ['paysandu', 'PA'],
  ['goias', 'GO'], ['vila nova', 'GO'], ['cuiaba', 'MT'], ['brasiliense', 'DF'], ['vitoria-es', 'ES']];
function uf(name) { const p = plain(name);
  if (p.includes('athletico')) return 'PR'; if (p.includes('goianiense')) return 'GO'; if (p.includes('atletico')) return 'MG';
  const t = TEAM_UF.find(([k]) => p.includes(k)); return t ? t[1] : ''; }
const ufLabel = k => UFN[k] ? `${UFN[k]} · ${k}` : 'Outros';
function teamGroups() { const g = {}; teams().forEach(t => (g[uf(t[0])] ||= []).push(t));
  return Object.keys(g).sort((a, b) => (a === '') - (b === '') || (UFN[a] || '').localeCompare(UFN[b] || '', 'pt')).map(k => [k, g[k]]); }
const favTeam = () => { const t = state.me ? state.me.team : state.pendingTeam; return t ? teams().find(x => x[0] === t) : null; };
function toast(msg, bad) { let d = $('#toast'); if (!d) { d = document.createElement('div'); d.id = 'toast'; d.setAttribute('role', 'status'); document.body.appendChild(d); }
  d.textContent = msg; d.className = bad ? 'bad show' : 'show'; clearTimeout(toast.t); toast.t = setTimeout(() => d.classList.remove('show'), bad ? 9000 : 2600); }
const teamOf = p => { const t = p.id === state.me?.id ? (state.me.team || p.team) : p.team; return (t && teams().find(x => x[0] === t)?.[0]) || ''; };
function teamBadge(p) { const t = p.id === state.me?.id ? (state.me.team || p.team) : p.team, tm = t && teams().find(x => x[0] === t);
  return tm ? badge(tm[1], 'mini') : '<span class="tb0" title="Sem time do coração">♡</span>'; }
function favSelect(ph) { if (!teams().length) return ''; const f = favTeam();
  return `<button class="favbtn" data-fav>${f ? `${badge(f[1], 'mini')}<span>${esc(f[0])}</span><small>trocar</small>` : `<span>${ph}</span>`}</button>`; }
function openFav() {
  if (!teams().length) return;
  let d = $('#favdlg'); if (!d) { d = document.createElement('div'); d.id = 'favdlg'; d.className = 'modal'; document.body.appendChild(d); }
  const cur = favTeam()?.[0] || '';
  d.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Escolher time do coração">
    <div class="sh-top"><h3>Seu time do coração</h3><button class="x" data-close aria-label="Fechar">✕</button></div>
    <div class="sh-body">${teamGroups().map(([k, list]) => `<h4>${esc(ufLabel(k))}</h4><div class="opts">${list.map(([n, b]) =>
      `<button class="opt ${n === cur ? 'on' : ''}" data-pick="${esc(n)}">${badge(b, 'mini')}<span>${esc(n)}</span></button>`).join('')}</div>`).join('')}
    ${cur ? '<p><button class="btn ghost" data-pick="">Remover meu time</button></p>' : ''}</div></div>`;
  d.hidden = false; document.body.classList.add('noscroll');
}
function closeFav() { const d = $('#favdlg'); if (d) d.hidden = true; document.body.classList.remove('noscroll'); }
function setFav(v) {
  if (!state.me) { const nm = $('#nm')?.value, pin = $('#pin')?.value; state.pendingTeam = v; render();
    if ($('#nm')) { $('#nm').value = nm || ''; $('#pin').value = pin || ''; } return; } state.me.team = v; store.set('me', state.me); store.set('fav.' + state.me.id, v); store.set('asked.' + state.me.id, 1); const m = mine(); if (m) m.team = v;
  if (cloud.meta) cloud.meta(state.me.id, { team: v })
    .then(() => toast(v ? 'Time salvo ✓ todos veem no ranking' : 'Time removido ✓'))
    .catch(e => { state.cloudErr = cloudMsg(e) + ' (o time ficou salvo só neste aparelho)'; toast('⚠ O time NÃO foi salvo para os outros: ' + cloudMsg(e), true); render(); });
  render(); }

function renderInicio() {
  const box = $('#v-inicio'), now = Date.now();
  if (!box.querySelector('.hero')) box.innerHTML = `<section class="hero">
    <i class="orb o1"></i><i class="orb o2"></i><i class="orb o3"></i>
    <div class="hero-txt">
      <h2 style="--i:0"><span>APITO</span><em>INICIAL</em></h2>
      <p class="tag" style="--i:1">Dê seu palpite · Brasileirão 2026</p>
      <p class="lead" id="hero-lead" style="--i:2"></p>
      <div class="acts" id="cta" style="--i:3"></div>
    </div>
    <div class="pitch" aria-hidden="true"><div class="fly"><span class="ball big"></span><i class="shade"></i></div></div>
  </section><div id="ini-dyn"></div>`;
  $('#hero-lead').textContent = state.me ? `Fala, ${state.me.name}! Bora palpitar a rodada e subir no ranking da galera.` : 'Dê seu palpite em cada jogo, some pontos e dispute o topo do ranking com a galera.';
  $('#cta').innerHTML = state.me
    ? '<button class="btn big" data-view="jogos">Fazer meus palpites</button><button class="btn big out" data-view="ranking">Ver ranking</button>'
    : '<button class="btn big" data-view="ranking">Entrar no bolão</button><button class="btn big out" data-view="jogos">Ver jogos</button>';
  const up = games().filter(g => !g.done && g.when > now).sort((a, b) => a.when - b.when), nx = up[0];
  const ps = Object.values(state.players).map(p => ({ name: p.name, pts: ptsOf(p) })).sort((a, b) => b.pts - a.pts), top = ps[0];
  const tick = up.slice(0, 8).map(g => `<span>${esc(g.home)} <b>×</b> ${esc(g.away)} · ${fmt(g.when)}</span>`).join('');
  const ft = favTeam(), fn = ft && up.find(g => g.home === ft[0] || g.away === ft[0]);
  const ng = fn || nx, ngLabel = fn ? `Próximo jogo do ${esc(ft[0])}` : 'Próximo jogo';
  const nextCard = `<div class="stat" style="--i:7"><small>${ngLabel}</small>${ng ? `<b class="tn one"><span class="nm">${badge(ng.hb, 'mini')}<span>${esc(ng.home)}</span></span><i>×</i><span class="nm"><span>${esc(ng.away)}</span>${badge(ng.ab, 'mini')}</span></b><span><em class="cd" data-when="${ng.when}">${left(ng.when)}</em> · ${fmt(ng.when)}</span>` : '<b>—</b><span>Sem jogos futuros</span>'}</div>`;
  const apito = ft ? `<div class="stat apito" style="--i:10"><small>Time do coração</small>${favSelect('')}<span>${fn ? 'O próximo jogo dele aparece no card ao lado.' : 'Sem jogos futuros.'}</span></div>`
    : `<div class="stat apito" style="--i:10"><small>Time do coração</small><b>Seu time aqui</b><span>${state.me ? 'Escolha o time do coração:' : 'Entre no bolão para escolher seu time.'}</span>${state.me ? favSelect('Escolher meu time ♥') : ''}</div>`;
  $('#ini-dyn').innerHTML = `${cloudBanner()}${tick ? `<div class="ticker" style="--i:4"><div>${tick}${tick}</div></div>` : ''}
    <div class="stats">
      <div class="stat" style="--i:5"><small>Jogadores no bolão</small><b class="cnt" data-to="${ps.length}">0</b></div>
      <div class="stat" style="--i:6"><small>Líder agora</small><b>${top && top.pts ? esc(top.name) : '—'}</b>${top && top.pts ? `<span>${top.pts} pts</span>` : '<span>Ninguém pontuou ainda</span>'}</div>
      ${nextCard}
    </div>
    <div class="stats rules">
      <div class="stat" style="--i:8"><b>3 pts</b><span>Cravou o placar</span></div>
      <div class="stat" style="--i:9"><b>1 pt</b><span>Acertou vencedor ou empate</span></div>
      ${apito}
    </div>`;
  const anim = $('main').classList.contains('anim');
  document.querySelectorAll('.cnt').forEach(el => { const to = +el.dataset.to; if (!anim || !to) return el.textContent = to;
    const t0 = performance.now(), step = t => { const k = Math.min(1, (t - t0) / 900); el.textContent = Math.round(to * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step); });
}

let warmed = false;   // baixa os escudos em segundo plano: a aba Times abre com tudo pronto
function warmCrests() {
  if (warmed || !games().length) return; warmed = true;
  setTimeout(() => { const seen = new Set(); games().forEach(g => [g.hb, g.ab].forEach(u => { if (u && !seen.has(u)) { seen.add(u); const i = new Image(); i.decoding = 'async'; i.src = u; } })); }, 1500);
}
function askFav() {   // quem já estava logado e nunca escolheu: pergunta o time do coração uma única vez
  if (state.favAsked || !state.me || state.me.team || !state.cloudOn || !teams().length) return;
  state.favAsked = 1; if (store.get('asked.' + state.me.id, 0)) return;
  store.set('asked.' + state.me.id, 1); openFav();
}
function render() {
  setPts(); warmCrests(); askFav();
  if (state.view === 'inicio') renderInicio();
  else if (state.view === 'jogos') renderJogos();
  else if (state.view === 'times') renderTimes();
  else if (state.view === 'class') renderClass();
  else if (state.view === 'art') renderArt();
  else if (state.view === 'grupos') renderGrupos();
  else renderRanking();
}
function renderSafe() { // não apaga o que a pessoa está digitando
  if (document.activeElement?.matches?.('input,textarea,select')) { setPts(); return; }
  render();
}
const VIEWS = ['inicio', 'jogos', 'times', 'class', 'art', 'ranking', 'grupos'];
function swapView(v, dir) {
  state.view = v; play(String(dir || ''));
  document.querySelectorAll('#tabs button, .hnav button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  syncMenu(v);
  VIEWS.forEach(k => $('#v-' + k).hidden = k !== v);
  render(); centerTab();
}
/* ---------- menu hambúrguer (Jogos, Classificação, Artilharia) ---------- */
const HM_NAMES = { jogos: 'Jogos', class: 'Classificação', art: 'Artilharia' };
function syncMenu(v) {
  const inside = v in HM_NAMES;
  document.querySelectorAll('[data-hm]').forEach(b => { b.classList.toggle('on', inside); const l = b.querySelector('.hm-l'); if (l) l.textContent = inside ? HM_NAMES[v] : 'Futebol'; });
  document.querySelectorAll('#hmenu button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
}
function closeHm() { const m = $('#hmenu'); if (!m || m.hidden || m.classList.contains('closing')) return; document.querySelectorAll('[data-hm]').forEach(b => b.setAttribute('aria-expanded', 'false')); m.classList.add('closing'); setTimeout(() => { m.hidden = true; m.classList.remove('closing'); }, 160); }
function toggleHm(btn) {
  const m = $('#hmenu'); if (!m.hidden) return closeHm();
  m.classList.remove('closing'); m.hidden = false; const r = btn.getBoundingClientRect();
  m.style.top = Math.round(r.bottom + 8) + 'px';
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  btn.setAttribute('aria-expanded', 'true'); m.querySelector('button')?.focus({ preventScroll: true });
}
addEventListener('resize', closeHm);
addEventListener('scroll', closeHm, { passive: true });

function centerTab() { // celular: mantém a aba ativa no meio da barra
  const c = document.querySelector('.tabs-in'), b = c && c.querySelector('button.on');
  if (c && b && c.scrollWidth > c.clientWidth) c.scrollTo({ left: b.offsetLeft - (c.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' });
}
/* transição: só a bola cruza a tela rolando; o conteúdo some e volta por baixo dela */
function ballWipe(v, dir) {
  const fx = document.createElement('div'); fx.id = 'ballfx';
  fx.innerHTML = '<i class="bf-shadow"></i><span class="bf-ball"><span class="bf-hop"><span class="ball bf-spin"></span></span></span>';
  if (dir < 0) fx.style.transform = 'scaleX(-1)';
  document.body.appendChild(fx);
  const W = innerWidth, D = 800, size = W < 600 ? 72 : 104, from = -(size + 30), to = W + 30;
  fx.style.setProperty('--bs', size + 'px');
  const o = { duration: D, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' };
  const move = [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }];
  fx.querySelector('.bf-ball').animate(move, o);
  fx.querySelector('.bf-shadow').animate(move, o);
  fx.querySelector('.bf-spin').animate([{ transform: 'rotate(0deg)' }, { transform: `rotate(${Math.round((to - from) / (Math.PI * size) * 360)}deg)` }], o);
  fx.querySelector('.bf-hop').animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-26px)', offset: .25 }, { transform: 'translateY(0)', offset: .5 },
    { transform: 'translateY(-14px)', offset: .75 }, { transform: 'translateY(0)' }], { duration: D, easing: 'ease-in-out', fill: 'forwards' });
  const m = $('main'), sl = 28 * dir;
  const out = m.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-sl}px)` }], { duration: D * .45, easing: 'ease-in', fill: 'forwards' });
  setTimeout(() => {
    swapView(v, dir); scrollTo({ top: 0, behavior: 'instant' }); out.cancel();
    m.animate([{ opacity: 0, transform: `translateX(${sl}px)` }, { opacity: 1, transform: 'none' }], { duration: D * .5, easing: 'ease-out' });
  }, D * .5);
  setTimeout(() => fx.remove(), D + 60);
}
const LITE = matchMedia('(max-width: 820px), (hover: none)');   // celular/tablet: sem a bola cruzando a tela
function liteSwap(v, dir) {   // troca na hora + um leve deslize (só opacity/transform, barato pro celular)
  swapView(v, dir); scrollTo({ top: 0, behavior: 'instant' });
  $('main').animate([{ opacity: 0, transform: `translateX(${14 * dir}px)` }, { opacity: 1, transform: 'none' }], { duration: 170, easing: 'ease-out' });
}
function show(v) {
  const dir = Math.sign(VIEWS.indexOf(v) - VIEWS.indexOf(state.view));
  if (document.getElementById('ballfx')) return;
  if (!dir) return swapView(v, dir);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return swapView(v, dir);
  ballWipe(v, dir);
}

/* ---------- eventos ---------- */
document.addEventListener('click', async e => {
  if (!e.target.closest('#tpick')) $('#tpick')?.classList.remove('open');
  if (!e.target.closest('#hmenu,[data-hm]')) closeHm();
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.hm !== undefined) return toggleHm(t);
  if (t.closest('#hmenu')) closeHm();
  if (t.dataset.tmenu !== undefined) { const o = $('#tpick').classList.toggle('open'); t.setAttribute('aria-expanded', o); return; }
  if (t.dataset.fav !== undefined) return openFav();
  if (t.dataset.close !== undefined) return closeFav();
  if (t.dataset.pick !== undefined) { setFav(t.dataset.pick); return closeFav(); }
  if (t.dataset.view) return show(t.dataset.view);
  if (t.dataset.grp !== undefined) { setGrp(t.dataset.grp); state.who = ''; return render(); }
  if (t.dataset.gjoin) { t.disabled = true; try { await joinGroup(t.dataset.gjoin); toast('Você entrou no grupo ✓'); } catch (e2) { toast('⚠ ' + groupErr(e2), true); } return render(); }
  if (t.dataset.gcopy) { try { await navigator.clipboard.writeText(inviteText(t.dataset.gcopy)); toast('Convite copiado ✓'); } catch { toast('Não consegui copiar. Código: ' + t.dataset.gcopy, true); } return; }
  if (t.dataset.gleave) { const c = t.dataset.gleave;
    if (!confirm(`Sair do grupo "${groupName(c)}"?`)) return;
    try { await cloud.leaveGroup(state.me.id, c); if (mine()?.groups) delete mine().groups[c]; setGrp(''); toast('Você saiu do grupo'); }
    catch (err) { toast('⚠ ' + groupErr(err), true); } return render(); }
  if (t.id === 'gcreate' || t.id === 'gjoin') {
    const err = $('#gerr'); err.textContent = ''; t.disabled = true;
    try { if (t.id === 'gcreate') await createGroup($('#gnm').value); else await joinGroup($('#gcd').value); toast('Grupo salvo ✓'); render(); }
    catch (e2) { const m = groupErr(e2); err.textContent = m; toast('⚠ ' + m, true); t.disabled = false; }
    return;
  }
  if (t.dataset.who !== undefined) { state.who = state.who === t.dataset.who ? '' : t.dataset.who; return render(); }
  if (t.dataset.r) { state.round = Math.min(ROUNDS, Math.max(1, state.round + +t.dataset.r)); play(t.dataset.r); return render(); }
  if (t.dataset.team) { state.team = t.dataset.team; store.set('team', state.team); play(); return render(); }
  if (t.id === 'savetok') { state.token = $('#tok').value.trim(); store.set('token', state.token); return bootstrap(true); }
  if (t.id === 'logout') { state.me = null; setGrp(''); state.pendingTeam = ''; store.set('me', null); return render(); }
  if (t.id === 'login') {
    t.disabled = true; $('#lerr').textContent = '';
    try { await login($('#nm').value, $('#pin').value); render();
      if (!state.me.team && teams().length && !store.get('asked.' + state.me.id, 0)) { store.set('asked.' + state.me.id, 1); openFav(); }   // pergunta o time só na 1ª vez
    }
    catch (err) { $('#lerr').textContent = err.code ? cloudMsg(err) : err.message; t.disabled = false; }
    return;
  }
  if (t.dataset.save) {
    if (!state.me) return show('ranking');
    const id = t.dataset.save, c = t.closest('.game');
    const h = c.querySelector('[data-h]').value, a = c.querySelector('[data-a]').value;
    if (h === '' || a === '') { t.textContent = 'Preencha os dois'; return setTimeout(render, 1200); }
    const g = games().find(x => x.id === id);
    if (g && Date.now() >= g.when) return render();
    const pick = [Math.max(0, +h | 0), Math.max(0, +a | 0)];
    t.disabled = true; t.textContent = 'Salvando…';
    try { await cloud.save(state.me.id, { [id]: pick }); if (mine()) mine().picks[id] = pick; t.textContent = 'Salvo ✓'; c.classList.add('flash'); t.classList.add('pop'); navigator.vibrate?.(30); }
    catch (err) { t.textContent = 'Erro ao salvar'; state.cloudErr = cloudMsg(err); }
    return setTimeout(render, 800);
  }
});
document.addEventListener('change', e => { if (e.target.id === 'rsel') { const d = Math.sign(+e.target.value - state.round); state.round = +e.target.value; play(String(d)); render(); } });

$('#theme').onclick = () => {
  const root = document.documentElement, btn = $('#theme'), n = root.dataset.theme === 'dark' ? 'light' : 'dark';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // véu com a cor do tema antigo: cobre, troca o tema por baixo e some devagar (só opacidade = leve)
  const veil = calm ? null : document.createElement('div');
  if (veil) {
    veil.style.cssText = 'position:fixed;inset:0;z-index:2000;pointer-events:none;will-change:opacity;background:' + getComputedStyle(root).getPropertyValue('--bg').trim();
    document.body.appendChild(veil);
  }
  root.dataset.theme = n; store.set('theme', n); icon();
  btn.animate([{ transform: 'rotate(-180deg) scale(.6)' }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  if (veil) veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' }).onfinish = () => veil.remove();
};
const icon = () => $('#theme').textContent = document.documentElement.dataset.theme === 'dark' ? '☀' : '☾';
icon();

$('.brand').onclick = () => show('inicio');
document.addEventListener('click', e => { if (e.target.id === 'favdlg') closeFav(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeHm(); closeFav(); $('#tpick')?.classList.remove('open'); } });
let sx = 0, sy = 0;
document.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
document.addEventListener('touchend', e => {
  if (state.view !== 'jogos' || !games().length || e.target.closest('input,select,.chips,.panel,details')) return;
  const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
  if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const d = dx < 0 ? 1 : -1; state.round = Math.min(ROUNDS, Math.max(1, state.round + d)); play(String(d)); render();
}, { passive: true });
play(); render();
bootstrap();
startCloud();
/* ---------- limpeza de versões antigas ---------- */
/* limpa o service worker e o cache de versões antigas (o site não é mais app instalável) */
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then(r => r.forEach(x => x.unregister())).catch(() => {});
if (window.caches) caches.keys().then(ks => ks.filter(k => k.startsWith('apito')).forEach(k => caches.delete(k))).catch(() => {});
