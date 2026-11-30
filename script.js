/* Bolão Brasileirão 2026 — HTML + CSS + JS puro, roda no GitHub Pages.
   Dados: football-data.org (plano grátis, competição BSA). */
const SEASON = '2026';
const ROUNDS = 38;
const API = `https://api.football-data.org/v4/competitions/BSA/matches?season=${SEASON}`;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('bra26.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bra26.' + k, JSON.stringify(v)); } catch {} }
};

const state = {
  all: store.get('games', { ts: 0, g: [] }),  // todos os jogos do campeonato
  token: store.get('token', ''),
  picks: store.get('picks', {}),       // {idEvent: [casa, fora]}
  friends: store.get('friends', {}),   // {nome: {id: [h,a]}}
  me: store.get('me', ''),
  round: 0, who: -1, team: store.get('team', ''), view: 'jogos', loading: false, failed: false
};

/* ---------- dados ---------- */
function norm(m) {
  const f = m.score?.fullTime || {};
  return {
    id: String(m.id), round: m.matchday, when: Date.parse(m.utcDate),
    home: m.homeTeam.shortName || m.homeTeam.name, away: m.awayTeam.shortName || m.awayTeam.name,
    hb: m.homeTeam.crest, ab: m.awayTeam.crest, venue: '',
    done: m.status === 'FINISHED' && f.home != null, hs: f.home ?? null, as: f.away ?? null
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
  return true;
}
async function bootstrap(force) {
  if (state.loading) return;
  if (games().length && !state.round) state.round = currentRound();
  if (!force && games().length && Date.now() - state.all.ts < 10 * 60e3) { setStatus(''); return render(); }
  state.loading = true; setStatus('Carregando jogos…');
  try {
    const ok = await fetchGames();
    if (ok) { state.round = state.round || currentRound();
      setStatus(`Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} <button onclick="bootstrap(true)">Atualizar</button>`); }
    else setStatus('');
  } catch (err) { setStatus(esc(err.message) + ' <button onclick="bootstrap(true)">Tentar de novo</button>'); }
  state.loading = false; render();
}
function setStatus(h) { $('#status').innerHTML = h; }
function tokenPanel() {
  return `<div class="panel"><label for="tok">Chave da API football-data.org (grátis)</label>
    <input type="text" id="tok" placeholder="Cole sua chave aqui" value="${esc(state.token)}" autocomplete="off">
    <p style="color:var(--mute);font-size:14px;margin:10px 0 0">Crie a conta em football-data.org/client/register, copie a chave que chega por e-mail e cole aqui. Ela fica só no seu navegador.</p>
    <div class="acts"><button class="btn" id="savetok">Salvar chave e carregar jogos</button></div></div>`;
}

/* ---------- pontuação ---------- */
const sign = (a, b) => Math.sign(a - b);
function points(pick, g) {
  if (!pick || !g.done) return null;
  if (pick[0] === g.hs && pick[1] === g.as) return 3;
  return sign(pick[0], pick[1]) === sign(g.hs, g.as) ? 1 : 0;
}
function total(picks) {
  return games().reduce((s, g) => s + (points(picks[g.id], g) || 0), 0);
}

/* ---------- UI ---------- */
const fmt = ms => new Date(ms).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const badge = u => u ? `<img src="${esc(u)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '';

function groupPicks(g) {
  const all = [[state.me || 'Você', state.picks], ...Object.entries(state.friends)].filter(([, p]) => p[g.id]);
  if (Date.now() < g.when || !all.length) return '';
  return `<details class="amigos"><summary>Palpites do grupo (${all.length})</summary><ul>${all.map(([n, p]) => {
    const pt = points(p[g.id], g);
    return `<li><span>${esc(n)}</span><b>${esc(p[g.id][0])} × ${esc(p[g.id][1])}</b>${pt === null ? '<span></span>' : `<span class="pts p${pt}">+${pt}</span>`}</li>`; }).join('')}</ul></details>`;
}
function picksPanel(r) {
  const list = games().filter(g => Date.now() >= g.when && r.picks[g.id]).sort((a, b) => b.when - a.when);
  return `<div class="panel"><h3 style="margin:0 0 8px">Palpites de ${esc(r.name)}</h3>${list.length ? `<table><thead><tr><th>Jogo</th><th class="n">Palpite</th><th class="n">Real</th><th class="n">Pts</th></tr></thead><tbody>${list.map(g => {
    const p = r.picks[g.id], pt = points(p, g);
    return `<tr><td>${esc(g.home)} × ${esc(g.away)}<br><small style="color:var(--mute)">Rodada ${g.round}</small></td><td class="n">${esc(p[0])} × ${esc(p[1])}</td><td class="n">${g.done ? g.hs + ' × ' + g.as : '—'}</td><td class="n">${pt === null ? '…' : '+' + pt}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Nenhum jogo já começado com palpite.</div>'}</div>`;
}

function card(g) {
  const locked = Date.now() >= g.when, p = state.picks[g.id], pts = points(p, g);
  const mid = g.done ? `<div class="score real">${g.hs} <small>×</small> ${g.as}</div>`
    : `<div class="score">
        <input type="number" inputmode="numeric" min="0" max="30" data-h="${g.id}" value="${p ? p[0] : ''}" ${locked ? 'disabled' : ''} aria-label="Gols ${esc(g.home)}">
        <span>×</span>
        <input type="number" inputmode="numeric" min="0" max="30" data-a="${g.id}" value="${p ? p[1] : ''}" ${locked ? 'disabled' : ''} aria-label="Gols ${esc(g.away)}">
      </div>`;
  let foot;
  if (g.done) foot = `<span>Seu palpite: ${p ? p[0] + ' × ' + p[1] : '—'}</span><span class="pts p${pts ?? 0}">${p ? '+' + pts + ' pt' + (pts === 1 ? '' : 's') : 'sem palpite'}</span>`;
  else if (locked) foot = `<span>Jogo em andamento — palpites fechados${p ? ` (${p[0]} × ${p[1]})` : ''}</span>`;
  else foot = `<span>${p ? 'Palpite salvo' : 'Sem palpite'}</span><button class="btn ${p ? 'ghost' : ''}" data-save="${g.id}">${p ? 'Atualizar' : 'Salvar palpite'}</button>`;
  return `<article class="game ${g.done ? 'done' : ''}">
    <div class="meta"><span>Rodada ${g.round} · ${fmt(g.when)}</span><span>${esc(g.venue || '')}</span></div>
    <div class="row"><div class="tm">${badge(g.hb)}<span>${esc(g.home)}</span></div>${mid}<div class="tm away">${badge(g.ab)}<span>${esc(g.away)}</span></div></div>
    <div class="foot">${foot}</div>${groupPicks(g)}</article>`;
}

function renderJogos() {
  if (!games().length) { $('#v-jogos').innerHTML = state.loading ? '<div class="empty">Carregando jogos…</div>' : tokenPanel(); return; }
  const list = games().filter(g => g.round === state.round).sort((a, b) => a.when - b.when);
  $('#v-jogos').innerHTML = `<div class="bar">
    <button class="nav" data-r="-1" ${state.round <= 1 ? 'disabled' : ''} aria-label="Rodada anterior">‹</button>
    <select id="rsel" aria-label="Escolher rodada">${Array.from({ length: ROUNDS }, (_, i) => i + 1).map(n =>
      `<option value="${n}" ${n === state.round ? 'selected' : ''}>Rodada ${n}${n === currentRound() ? ' (atual)' : ''}</option>`).join('')}</select>
    <button class="nav" data-r="1" ${state.round >= ROUNDS ? 'disabled' : ''} aria-label="Próxima rodada">›</button></div>
    ${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : '<div class="empty">Sem jogos nesta rodada.</div>'}`;
}

function teams() {
  const m = new Map();
  games().forEach(g => { m.set(g.home, g.hb); m.set(g.away, g.ab); });
  return [...m].sort((a, b) => a[0].localeCompare(b[0], 'pt'));
}
function renderTimes() {
  const ts = teams();
  if (!ts.length) { $('#v-times').innerHTML = '<div class="empty">Carregando times…</div>'; return; }
  if (!state.team || !ts.some(t => t[0] === state.team)) state.team = ts[0][0];
  const mine = games().filter(g => g.home === state.team || g.away === state.team).sort((a, b) => a.when - b.when);
  const next = mine.filter(g => !g.done), past = mine.filter(g => g.done).reverse().slice(0, 5);
  $('#v-times').innerHTML = `<div class="chips" role="tablist">${ts.map(([n, b]) =>
    `<button class="team ${n === state.team ? 'on' : ''}" data-team="${esc(n)}">${badge(b)}${esc(n)}</button>`).join('')}</div>
    <h3>Próximos jogos do ${esc(state.team)}</h3>
    ${next.length ? `<div class="grid">${next.map(card).join('')}</div>` : '<div class="empty">Sem jogos futuros carregados.</div>'}
    ${past.length ? `<h3>Últimos resultados</h3><div class="grid">${past.map(card).join('')}</div>` : ''}`;
}

function encode() {
  return btoa(unescape(encodeURIComponent(JSON.stringify({ n: state.me, p: state.picks }))));
}
function decode(s) { return JSON.parse(decodeURIComponent(escape(atob(s)))); }
const shareLink = () => location.href.split('#')[0] + '#p=' + encode();

function stats(picks) {
  let ex = 0, win = 0, n = 0;
  games().forEach(g => { const p = points(picks[g.id], g); if (p !== null) { n++; if (p === 3) ex++; else if (p === 1) win++; } });
  return { ex, win, n };
}
function renderRanking() {
  const rows = [{ name: state.me || 'Você', picks: state.picks, me: true },
    ...Object.entries(state.friends).map(([name, picks]) => ({ name, picks }))]
    .map(r => ({ ...r, pts: total(r.picks), ...stats(r.picks) })).sort((a, b) => b.pts - a.pts || b.ex - a.ex);
  state.rows = rows;
  $('#v-ranking').innerHTML = tokenPanel() + `
  <div class="panel"><label for="me">Seu nome no ranking</label>
    <input type="text" id="me" maxlength="20" placeholder="Ex.: Carlos" value="${esc(state.me)}">
    <p style="color:var(--mute);font-size:14px;margin:10px 0 0">Seus palpites ficam salvos neste navegador. Para comparar com os amigos, cada um copia o seu link e manda no grupo; ao abrir o link, os palpites entram no seu ranking.</p>
    <div class="acts"><button class="btn" id="copy">Copiar meu link</button></div></div>
  <div class="panel"><label for="imp">Colar link ou código de um amigo</label>
    <textarea id="imp" rows="2" placeholder="Cole aqui o link recebido"></textarea>
    <div class="acts"><button class="btn ghost" id="add">Adicionar amigo</button></div></div>
  <div class="panel" style="overflow-x:auto"><table><thead><tr><th>#</th><th>Nome</th><th class="n">Cravadas</th><th class="n">Vencedor</th><th class="n">Pts</th><th></th></tr></thead><tbody>
  ${rows.map((r, i) => `<tr class="${r.me ? 'me' : ''}"><td>${i + 1}</td><td><button class="lnk" data-who="${i}" title="Ver palpites">${esc(r.name)}</button></td><td class="n">${r.ex}</td><td class="n">${r.win}</td><td class="n big">${r.pts}</td>
  <td>${r.me ? '' : `<button class="x" data-del="${esc(r.name)}" aria-label="Remover ${esc(r.name)}">✕</button>`}</td></tr>`).join('')}
  </tbody></table></div>
  <p style="color:var(--mute);font-size:14px">Toque no nome de alguém para ver os palpites dos jogos que já começaram.</p>${rows[state.who] ? picksPanel(rows[state.who]) : ''}`;
}

function render() {
  $('#pts-me').textContent = total(state.picks) + ' pts';
  if (state.view === 'jogos') renderJogos();
  else if (state.view === 'times') renderTimes();
  else renderRanking();
}

function show(v) {
  state.view = v;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  ['jogos', 'times', 'ranking'].forEach(k => $('#v-' + k).hidden = k !== v);
  render();
}

/* ---------- eventos ---------- */
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.view) return show(t.dataset.view);
  if (t.dataset.who !== undefined) { state.who = state.who === +t.dataset.who ? -1 : +t.dataset.who; return render(); }
  if (t.dataset.r) { state.round = Math.min(ROUNDS, Math.max(1, state.round + +t.dataset.r)); return render(); }
  if (t.id === 'savetok') { state.token = $('#tok').value.trim(); store.set('token', state.token); return bootstrap(true); }
  if (t.dataset.team) { state.team = t.dataset.team; store.set('team', state.team); return render(); }
  if (t.dataset.save) {
    const id = t.dataset.save, card = t.closest('.game');
    const h = card.querySelector('[data-h]').value, a = card.querySelector('[data-a]').value;
    if (h === '' || a === '') { t.textContent = 'Preencha os dois'; return setTimeout(render, 1200); }
    const g = games().find(x => x.id === id);
    if (g && Date.now() >= g.when) return render();
    state.picks[id] = [Math.max(0, +h | 0), Math.max(0, +a | 0)]; store.set('picks', state.picks);
    t.textContent = 'Salvo ✓'; return setTimeout(render, 700);
  }
  if (t.id === 'copy') {
    if (!state.me) { alert('Digite seu nome primeiro.'); return $('#me').focus(); }
    const link = shareLink();
    try { await navigator.clipboard.writeText(link); t.textContent = 'Link copiado ✓'; }
    catch { prompt('Copie seu link:', link); }
  }
  if (t.id === 'add') {
    const raw = $('#imp').value.trim().split('#p=').pop(); if (!raw) return;
    try { importFriend(decode(raw)); } catch { alert('Link ou código inválido.'); }
  }
  if (t.dataset.del) { delete state.friends[t.dataset.del]; store.set('friends', state.friends); render(); }
});
document.addEventListener('change', e => { if (e.target.id === 'rsel') { state.round = +e.target.value; render(); } });
document.addEventListener('input', e => {
  if (e.target.id === 'me') { state.me = e.target.value.trim(); store.set('me', state.me); }
});
function importFriend(d) {
  if (!d?.n || typeof d.p !== 'object') throw 0;
  if (d.n === state.me) return alert('Esse é o seu próprio link.');
  state.friends[d.n.slice(0, 20)] = d.p; store.set('friends', state.friends);
  show('ranking');
}

$('#theme').onclick = () => {
  const n = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = n; store.set('theme', n); icon();
};
const icon = () => $('#theme').textContent = document.documentElement.dataset.theme === 'dark' ? '☀' : '☾';
icon();

if (location.hash.startsWith('#p=')) {
  try {
    const d = decode(location.hash.slice(3));
    if (confirm(`Adicionar os palpites de ${d.n} ao seu ranking?`)) importFriend(d);
  } catch {}
  history.replaceState(null, '', location.pathname);
}
render();
bootstrap();
