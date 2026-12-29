/* Zee Roo Cup Club: league hub. Reads ESPN's public fantasy API straight from the browser. */
(() => {
'use strict';

const CFG = window.ZRC_CONFIG;
const T = CFG.theme;
const LID = CFG.leagueId;
const FANTASY = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl';
const NFL_SB = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const REFRESH_MS = 60 * 1000;

const SLOT = {0:'QB',1:'TQB',2:'RB',3:'RB/WR',4:'WR',5:'WR/TE',6:'TE',7:'OP',16:'D/ST',17:'K',20:'BN',21:'IR',23:'FLEX'};
const SLOT_ORDER = [0,1,2,3,4,5,6,23,7,17,16];
const POS = {1:'QB',2:'RB',3:'WR',4:'TE',5:'K',16:'D/ST'};
const TIER_ORDER = {WINNERS_BRACKET:0, WINNERS_CONSOLATION_LADDER:1, LOSERS_CONSOLATION_LADDER:2, NONE:3};

const S = {
  season: null, lg: null, pro: {}, nfl: {}, boxes: {}, history: {}, historyState: 'idle',
  tab: 'live', weekSel: null, open: new Set(), mgrOpen: new Set(), updated: null
};

/* ---------------- helpers ---------------- */
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f1 = n => (Math.round((n || 0) * 10) / 10).toFixed(1);
const f2 = n => (n || 0).toFixed(2);
const pct = p => Math.round(p * 100) + '%';
const money = n => (n === null || n === undefined || n === '') ? '$—' : '$' + Number(n).toLocaleString();
const sum = a => a.reduce((x, y) => x + y, 0);
const timeStr = d => d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});

async function getJSON(url, filter) {
  const opts = filter ? {headers: {'x-fantasy-filter': JSON.stringify(filter)}} : {};
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const leagueURL = (season, views, extra = '') =>
  `${FANTASY}/seasons/${season}/segments/0/leagues/${LID}?${views.map(v => 'view=' + v).join('&')}${extra}`;

function pickSeason() {
  if (CFG.season && CFG.season !== 'auto') return +CFG.season;
  const d = new Date();
  return d.getMonth() < 7 ? d.getFullYear() - 1 : d.getFullYear(); // Jan–Jul still belongs to last season
}

/* ---------------- league model ---------------- */
function buildLeague(d) {
  const members = {};
  (d.members || []).forEach(m => { members[m.id] = m; });
  const teams = {};
  (d.teams || []).forEach(t => {
    const owners = t.owners || [];
    teams[t.id] = {
      id: t.id,
      name: (t.name || `${t.location || ''} ${t.nickname || ''}`).trim(),
      abbrev: t.abbrev, logo: t.logo, owners,
      owner: t.primaryOwner || owners[0],
      seed: t.playoffSeed || 0,
      finalRank: t.rankCalculatedFinal || t.rankFinal || 0,
      rec: (t.record && t.record.overall) || {wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0}
    };
  });
  const ss = (d.settings && d.settings.scheduleSettings) || {};
  const playoffTeams = ss.playoffTeamCount || 0;
  return {
    season: d.seasonId, members, teams,
    schedule: d.schedule || [],
    settings: d.settings || {}, status: d.status || {},
    reg: ss.matchupPeriodCount || 14,
    playoffTeams,
    rounds: Math.ceil(Math.log2(Math.max(2, playoffTeams))),
    currentMp: (d.status && d.status.currentMatchupPeriod) || 1,
    sp: d.scoringPeriodId,
    size: (d.settings && d.settings.size) || Object.keys(teams).length
  };
}

const isDone = g => g.winner && g.winner !== 'UNDECIDED';
const isPair = g => g.home && g.away;
const winnerId = g => g.winner === 'HOME' ? g.home.teamId : g.winner === 'AWAY' ? g.away.teamId : null;
const loserId = g => g.winner === 'HOME' ? g.away.teamId : g.winner === 'AWAY' ? g.home.teamId : null;

function personName(id, lg) {
  const c = CFG.managers && CFG.managers[id];
  if (c && c.nickname) return c.nickname;
  let m = (lg && lg.members[id]) || (S.lg && S.lg.members[id]);
  if (!m) m = Object.values(S.history).map(h => h.members[id]).find(Boolean);
  if (!m) return 'Unknown';
  const fn = (m.firstName || '').trim();
  return fn ? fn[0].toUpperCase() + fn.slice(1) : m.displayName;
}
// Display name for a team: its team name that season (falls back to the owner's name)
function mgr(teamId, lg = S.lg) {
  const t = lg.teams[teamId];
  if (!t) return 'TBD';
  return t.name || ownerNames(teamId, lg);
}
function ownerNames(teamId, lg = S.lg) {
  const t = lg.teams[teamId];
  if (!t) return '';
  const ids = t.owners.length ? t.owners : [t.owner];
  return [...new Set(ids.map(id => personName(id, lg)))].join(' & '); // one person can have two ESPN logins
}
// For all-time tables keyed by owner: their most recent team name
function ownerTeamName(owner) {
  const lg = [S.lg, ...Object.values(S.history).sort((a, b) => b.season - a.season)]
    .find(l => Object.values(l.teams).some(t => t.owner === owner));
  const t = lg && Object.values(lg.teams).find(t => t.owner === owner);
  return t ? t.name : personName(owner);
}

function weekLabel(mp, lg = S.lg) {
  if (mp <= lg.reg) return `Week ${mp}`;
  const r = mp - lg.reg;
  if (r === lg.rounds) return 'Championship';
  if (r === lg.rounds - 1) return 'Semifinals';
  return `Playoff Round ${r}`;
}
function tierLabel(tier) {
  return tier === 'WINNERS_BRACKET' ? 'Playoffs'
    : tier === 'LOSERS_CONSOLATION_LADDER' ? T.toiletBowl
    : tier === 'WINNERS_CONSOLATION_LADDER' ? T.placementGames : 'Matchup';
}
function finalGame(lg) {
  const mp = lg.reg + lg.rounds;
  return lg.schedule.find(g => g.matchupPeriodId === mp && g.playoffTierType === 'WINNERS_BRACKET' && isPair(g));
}
function seasonOver(lg) { const f = finalGame(lg); return !!(f && isDone(f)); }

function phaseLabel() {
  const lg = S.lg;
  if (seasonOver(lg)) return `${lg.season} season complete`;
  return lg.currentMp <= lg.reg ? `Week ${lg.currentMp}` : `Playoffs · ${weekLabel(lg.currentMp).replace('Playoff ', '')}`;
}

/* Per-team numbers for a season, from finished games */
function teamStats(lg, teamId) {
  const games = lg.schedule.filter(g => isPair(g) && isDone(g) && (g.home.teamId === teamId || g.away.teamId === teamId))
    .sort((a, b) => a.matchupPeriodId - b.matchupPeriodId);
  const scores = games.map(g => g.home.teamId === teamId ? g.home.totalPoints : g.away.totalPoints);
  const form = games.slice(-5).map(g => winnerId(g) === teamId ? 'W' : 'L');
  // all-play: every regular-season week, compare against every other team
  let apW = 0, apL = 0;
  for (let mp = 1; mp <= lg.reg; mp++) {
    const wk = lg.schedule.filter(g => g.matchupPeriodId === mp && isPair(g) && isDone(g));
    if (!wk.length) continue;
    const all = wk.flatMap(g => [{id: g.home.teamId, s: g.home.totalPoints}, {id: g.away.teamId, s: g.away.totalPoints}]);
    const me = all.find(x => x.id === teamId);
    if (!me) continue;
    all.forEach(o => { if (o.id !== teamId) { if (me.s > o.s) apW++; else if (me.s < o.s) apL++; } });
  }
  const regGames = games.filter(g => g.playoffTierType === 'NONE');
  const regScores = regGames.map(g => g.home.teamId === teamId ? g.home.totalPoints : g.away.totalPoints);
  return {
    high: scores.length ? Math.max(...scores) : 0,
    low: scores.length ? Math.min(...scores) : 0,
    avg: regScores.length ? sum(regScores) / regScores.length : 0,
    form, apW, apL,
    last3: scores.slice(-3).length ? sum(scores.slice(-3)) / scores.slice(-3).length : 0
  };
}

function regSeasonPF(lg) {
  const pf = {};
  Object.keys(lg.teams).forEach(id => { pf[id] = 0; });
  lg.schedule.filter(g => g.playoffTierType === 'NONE' && isDone(g)).forEach(g => {
    pf[g.home.teamId] = (pf[g.home.teamId] || 0) + g.home.totalPoints;
    if (g.away) pf[g.away.teamId] = (pf[g.away.teamId] || 0) + g.away.totalPoints;
  });
  return pf;
}

function seasonSummary(lg) {
  const f = finalGame(lg);
  const regDone = lg.currentMp > lg.reg || seasonOver(lg);
  const pf = regSeasonPF(lg);
  const ids = Object.keys(lg.teams).map(Number);
  const mostPts = ids.slice().sort((a, b) => pf[b] - pf[a])[0];
  const seed1 = ids.find(id => lg.teams[id].seed === 1);
  const last = ids.find(id => lg.teams[id].finalRank === lg.size);
  return {
    done: !!(f && isDone(f)),
    champion: f && isDone(f) ? winnerId(f) : null,
    runnerUp: f && isDone(f) ? loserId(f) : null,
    regSeason: regDone ? seed1 : null,
    mostPoints: regDone ? mostPts : null,
    mostPointsVal: pf[mostPts],
    lastPlace: f && isDone(f) && last ? last : null,
    thirdPlace: thirdPlaceOf(lg)
  };
}

// 3rd place = winner of the final-week game between the two semifinal losers
function thirdPlaceOf(lg) {
  const lastMp = lg.reg + lg.rounds;
  const semiLosers = lg.schedule
    .filter(g => g.matchupPeriodId === lastMp - 1 && g.playoffTierType === 'WINNERS_BRACKET' && isPair(g) && isDone(g))
    .map(loserId);
  const g = lg.schedule.find(g => g.matchupPeriodId === lastMp && isPair(g) &&
    semiLosers.includes(g.home.teamId) && semiLosers.includes(g.away.teamId));
  if (g && isDone(g)) return winnerId(g);
  if (seasonOver(lg)) {
    const r3 = Object.values(lg.teams).find(t => t.finalRank === 3);
    if (r3) return r3.id;
  }
  return null;
}

/* ---------------- money (cash, from config.js) ---------------- */
function buyInFor(season) {
  const b = (CFG.winnings && CFG.winnings.buyIns) || {};
  const yrs = Object.keys(b).map(Number).sort((x, y) => x - y);
  const hit = yrs.filter(y => y <= season).pop();
  return hit !== undefined ? b[hit] : (yrs.length ? b[yrs[0]] : 0);
}
function payoutsFor(season, size) {
  const pot = buyInFor(season) * size;
  return ((CFG.winnings && CFG.winnings.payouts) || []).map(p => ({...p, amount: Math.round(pot * (p.percent || 0) / 100)}));
}

/* ---------------- weekly box scores ---------------- */
function spForMp(mp) {
  const lg = S.lg;
  const per = lg.settings.scheduleSettings && lg.settings.scheduleSettings.matchupPeriods && lg.settings.scheduleSettings.matchupPeriods[mp];
  const weeks = per && per.length ? per : [mp];
  // After the championship ESPN's scoring week keeps climbing (18, 19) while the matchup stays put,
  // so only use it when it really belongs to this matchup.
  if (mp === lg.currentMp && weeks.includes(lg.sp)) return lg.sp;
  return weeks[weeks.length - 1];
}

function gameFor(proId, sp) {
  const p = S.pro[proId];
  if (!p) return null;
  const g = p.games[sp] && p.games[sp][0];
  if (!g) return {bye: true};
  const home = g.homeProTeamId === proId;
  const oppId = home ? g.awayProTeamId : g.homeProTeamId;
  const opp = S.pro[oppId] ? S.pro[oppId].abbrev : '';
  return {id: String(g.id), opp, home, date: g.date};
}
function liveState(proId, sp, mp) {
  const g = gameFor(proId, sp);
  if (!g) return {state: 'pre', text: ''};
  if (g.bye) return {state: 'bye', text: 'BYE'};
  const vs = (g.home ? 'vs ' : '@ ') + g.opp;
  if (mp < S.lg.currentMp) return {state: 'post', text: vs};
  // Looked up by game id: a result from another week can never be applied to this game.
  const ev = S.nfl[g.id];
  if (ev) return {state: ev.state, gameId: g.id, text: `${vs} · ${ev.state === 'pre' ? ev.when : ev.detail}`};
  // No word from the scoreboard: go by kickoff time, and never call a game final on a guess.
  return {state: g.date && g.date <= Date.now() ? 'in' : 'pre', gameId: g.id, text: vs};
}
// True once every NFL game in the week is confirmed final
function weekFinal(sp, mp) {
  if (mp < S.lg.currentMp) return true;
  const ids = new Set(Object.values(S.pro).flatMap(t => (t.games[sp] || []).map(g => String(g.id))));
  return ids.size > 0 && [...ids].every(id => S.nfl[id] && S.nfl[id].state === 'post');
}

function parseSide(side, sp, mp) {
  if (!side) return null;
  const roster = (side.rosterForCurrentScoringPeriod || side.rosterForMatchupPeriod || {}).entries || [];
  const players = roster.map(e => {
    const p = e.playerPoolEntry.player;
    const st = p.stats || [];
    const act = st.find(s => s.scoringPeriodId === sp && s.statSourceId === 0);
    const prj = st.find(s => s.scoringPeriodId === sp && s.statSourceId === 1);
    const live = liveState(p.proTeamId, sp, mp);
    return {
      name: p.fullName, pos: POS[p.defaultPositionId] || '', slot: e.lineupSlotId,
      pro: p.proTeamId, proAbbr: S.pro[p.proTeamId] ? S.pro[p.proTeamId].abbrev : '',
      pts: act ? act.appliedTotal : 0, proj: prj ? prj.appliedTotal : 0,
      inj: p.injuryStatus && p.injuryStatus !== 'ACTIVE' ? p.injuryStatus : '',
      live
    };
  });
  const isStarter = p => p.slot !== 20 && p.slot !== 21;
  const starters = players.filter(isStarter).sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
  const bench = players.filter(p => !isStarter(p));
  const score = side.totalPointsLive ?? side.totalPoints ?? 0;
  const ours = sum(starters.map(p => p.live.state === 'post' ? p.pts : Math.max(p.pts, p.proj)));
  const espn = side.totalProjectedPointsLive;
  const proj = (espn && espn > 0) ? espn : (starters.length ? ours : score);
  return {teamId: side.teamId, score, proj, starters, bench};
}

async function loadBox(mp, force) {
  if (S.boxes[mp] && !force && !S.boxes[mp].live) return S.boxes[mp];
  const sp = spForMp(mp);
  const d = await getJSON(
    leagueURL(S.season, ['mBoxscore', 'mMatchupScore', 'mScoreboard'], `&scoringPeriodId=${sp}`),
    {schedule: {filterMatchupPeriodIds: {value: [mp]}}}
  );
  const matchups = (d.schedule || []).filter(g => g.matchupPeriodId === mp).map(g => ({
    id: g.id, mp, tier: g.playoffTierType || 'NONE', winner: g.winner,
    home: parseSide(g.home, sp, mp), away: parseSide(g.away, sp, mp)
  })).sort((a, b) => (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9));
  S.boxes[mp] = {mp, sp, matchups, live: mp === S.lg.currentMp};
  return S.boxes[mp];
}

async function loadNFL() {
  try {
    // Always ask for the league's own week. Left to itself the scoreboard keeps showing last week
    // for a day or two after the fantasy league has moved on.
    const d = await getJSON(`${NFL_SB}?dates=${S.season}&seasontype=2&week=${spForMp(S.lg.currentMp)}`);
    const map = {};
    (d.events || []).forEach(ev => {
      const c = ev.competitions[0];
      const st = ev.status.type;
      const when = new Date(ev.date).toLocaleString([], {weekday: 'short', hour: 'numeric', minute: '2-digit'});
      const info = {
        id: String(ev.id), name: ev.shortName, date: new Date(ev.date), detail: st.shortDetail,
        // postponed games come back as "post" but not completed: they haven't been played
        state: st.state === 'post' && !st.completed ? 'pre' : st.state,
        when: st.state === 'post' && !st.completed ? st.shortDetail : when,
        network: c.broadcasts && c.broadcasts[0] && c.broadcasts[0].names ? c.broadcasts[0].names[0] : '',
        odds: c.odds && c.odds[0] ? c.odds[0].details : ''
      };
      map[info.id] = info;
    });
    S.nfl = map;
  } catch (e) { /* the NFL scoreboard is a bonus; ignore failures */ }
}

async function loadPro() {
  const d = await getJSON(`${FANTASY}/seasons/${S.season}?view=proTeamSchedules_wl`);
  const pro = {};
  ((d.settings && d.settings.proTeams) || []).forEach(t => {
    pro[t.id] = {abbrev: (t.abbrev || '').toUpperCase(), name: t.name, games: t.proGamesByScoringPeriod || {}};
  });
  S.pro = pro;
}

async function loadCore() {
  const d = await getJSON(leagueURL(S.season, ['mTeam', 'mSettings', 'mStandings', 'mMatchupScore']));
  S.lg = buildLeague(d);
}

async function loadHistory() {
  if (S.historyState !== 'idle') return;
  S.historyState = 'loading';
  const prev = (S.lg.status.previousSeasons || []).slice().sort((a, b) => b - a);
  await Promise.all(prev.map(async y => {
    try {
      const d = await getJSON(leagueURL(y, ['mTeam', 'mSettings', 'mMatchupScore']));
      S.history[y] = buildLeague(d);
    } catch (e) { /* private or missing season */ }
  }));
  S.historyState = 'done';
  if (['history', 'managers', 'winnings', 'parlay'].includes(S.tab)) render();
}

/* ---------------- win probability ---------------- */
function winProb(a, b, winner) {
  if (!b) return 1;
  if (winner === 'HOME') return 1;
  if (winner === 'AWAY') return 0;
  const rem = Math.max(0, a.proj - a.score) + Math.max(0, b.proj - b.score);
  const sd = Math.max(2, 0.17 * rem + 1.5);
  return 1 / (1 + Math.exp(-1.7 * (a.proj - b.proj) / sd));
}

/* ---------------- headlines ---------------- */
function shortName(p) {
  if (p.pos === 'D/ST') return p.name;
  const parts = p.name.split(' ');
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : p.name;
}

function makeHeadlines(box) {
  const lg = S.lg, out = [];
  const pairs = box.matchups.filter(m => m.away);
  const byes = box.matchups.filter(m => !m.away && m.tier === 'WINNERS_BRACKET');
  const started = pairs.some(m => m.home.score > 0 || m.away.score > 0);
  const seed = id => lg.teams[id] ? lg.teams[id].seed : 0;

  pairs.forEach(m => {
    const a = m.home, b = m.away, tag = tierLabel(m.tier), hot = m.tier === 'WINNERS_BRACKET';
    if (isDone(m)) {
      const w = m.winner === 'HOME' ? a : b, l = m.winner === 'HOME' ? b : a;
      out.push({tag, hot, text: `${mgr(w.teamId)} beat ${mgr(l.teamId)} ${f1(w.score)}–${f1(l.score)}`});
    } else if (started) {
      const lead = a.score >= b.score ? a : b, trail = lead === a ? b : a;
      const projLead = a.proj >= b.proj ? a : b;
      const flip = projLead !== lead ? ` (${mgr(projLead.teamId)} projected to win)` : '';
      out.push({tag, hot, text: lead.score === trail.score
        ? `${mgr(a.teamId)} and ${mgr(b.teamId)} tied at ${f1(a.score)}`
        : `${mgr(lead.teamId)} leads ${mgr(trail.teamId)} ${f1(lead.score)}–${f1(trail.score)}${flip}`});
    } else {
      const fav = a.proj >= b.proj ? a : b, dog = fav === a ? b : a;
      const d = fav.proj - dog.proj;
      out.push({tag, hot, text: d < 3
        ? `${mgr(a.teamId)} vs ${mgr(b.teamId)} projected as a coin flip`
        : `${mgr(fav.teamId)} projected over ${mgr(dog.teamId)} by ${f1(d)}`});
    }
    if (m.tier === 'WINNERS_BRACKET' && !isDone(m)) {
      const fav = a.proj >= b.proj ? a : b, dog = fav === a ? b : a;
      if (seed(fav.teamId) > seed(dog.teamId)) {
        out.push({tag: 'Upset watch', hot: true, text: `#${seed(fav.teamId)} ${mgr(fav.teamId)} projected to knock off #${seed(dog.teamId)} ${mgr(dog.teamId)}`});
      }
    }
  });

  if (byes.length) out.push({tag: 'Bye', text: `${byes.map(m => mgr(m.home.teamId)).join(' and ')} on a bye, waiting for next round`});

  if (started) {
    const sides = box.matchups.flatMap(m => [m.home, m.away]).filter(Boolean);
    const allStarters = sides.flatMap(s => s.starters.map(p => ({...p, owner: s.teamId})));
    const top = allStarters.sort((x, y) => y.pts - x.pts)[0];
    if (top && top.pts > 0) out.push({tag: 'Top pump', text: `${shortName(top)} has ${f1(top.pts)} for ${mgr(top.owner)}`});
    const benchers = sides.flatMap(s => s.bench.map(p => ({...p, owner: s.teamId}))).sort((x, y) => y.pts - x.pts)[0];
    if (benchers && benchers.pts >= 12) out.push({tag: 'Bench', text: `${mgr(benchers.owner)} left ${f1(benchers.pts)} from ${shortName(benchers)} on the bench`});
    const hi = sides.slice().sort((x, y) => y.score - x.score)[0];
    if (hi && hi.score > 0) out.push({tag: 'High score', text: `${mgr(hi.teamId)} leads the week with ${f1(hi.score)}`});
  }

  if (lg.currentMp <= lg.reg) {
    const first = Object.values(lg.teams).sort((x, y) => (x.seed || 99) - (y.seed || 99))[0];
    if (first) out.push({tag: 'Standings', text: `${mgr(first.id)} in first at ${first.rec.wins}-${first.rec.losses}`});
  }
  return out.slice(0, 9);
}

/* ---------------- render: shell ---------------- */
function tabs() {
  return [
    ['live', T.liveTab], ['donut', T.donutTab || 'Donut Watch'], ['parlay', T.parlayTab || 'Parlay'], ['pick', T.pickTab], ['week', weekLabel(S.lg.currentMp)], ['bracket', T.bracketTab],
    ['winnings', T.winningsTab], ['managers', T.managersTab], ['history', T.historyTab], ['rules', T.rulesTab]
  ];
}

function renderShell() {
  document.title = T.siteTitle;
  $('#site-title').textContent = T.siteTitle;
  $('#site-tagline').textContent = T.tagline;
  $('#footer').textContent = T.footer;
  $('#phase-chip').textContent = phaseLabel();
  $('#tabs').innerHTML = tabs().map(([id, label]) =>
    `<button class="tab" role="tab" data-tab="${id}" aria-selected="${S.tab === id}">${esc(label)}</button>`).join('');
}

function renderTicker() {
  const box = S.boxes[S.lg.currentMp];
  if (!box) { $('#ticker').innerHTML = ''; return; }
  const short = weekLabel(box.mp).replace('Playoff Round ', 'Rd ').replace('Championship', 'Final').replace('Semifinals', 'Semis');
  $('#ticker').innerHTML = `<div class="tick-week">${esc(short)}<br>${seasonOver(S.lg) ? 'Final' : 'Live'}</div>` +
    box.matchups.map(m => {
      const row = (s, lead) => `<div class="tick-row ${lead ? 'lead' : ''}"><span>${esc(mgr(s.teamId))}</span><span class="num">${f2(s.score)}</span></div>`;
      if (!m.away) return `<button class="tick" data-mu="${m.mp}-${m.id}">${row(m.home, false)}<div class="tick-bye">Bye</div></button>`;
      return `<button class="tick" data-mu="${m.mp}-${m.id}">${row(m.home, m.home.score > m.away.score)}${row(m.away, m.away.score > m.home.score)}</button>`;
    }).join('');
}

function render() {
  if (!S.lg) return;
  renderShell();
  renderTicker();
  // don't redraw over someone typing in the parlay form
  if (S.tab === 'parlay' && PL.editing && document.getElementById('parlay-form')) return;
  const views = {live: viewLive, donut: viewDonut, parlay: viewParlay, pick: viewPick, week: viewWeek, bracket: viewBracket, winnings: viewWinnings, managers: viewManagers, history: viewHistory, rules: viewRules};
  try {
    $('#view').innerHTML = (views[S.tab] || viewLive)();
  } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<div class="error">Something spilled while drawing this tab. Try refreshing.</div>`;
  }
}

const logo = (t, cls = '') => t && t.logo
  ? `<img class="logo ${cls}" src="${esc(t.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">`
  : `<span class="logo ${cls}"></span>`;
const stamp = () => `<div class="stamp">Updated ${S.updated ? timeStr(S.updated) : '—'} · refreshes every minute</div>`;

/* ---------------- Live ---------------- */
function viewLive() {
  const box = S.boxes[S.lg.currentMp];
  if (!box) return `<div class="loading">Loading this week…</div>`;
  const heads = makeHeadlines(box);
  const headHTML = heads.length
    ? `<ul class="headlines">${heads.map(h => `<li><span class="tag ${h.hot ? 'hot' : ''}">${esc(h.tag)}</span><span>${esc(h.text)}</span></li>`).join('')}</ul>`
    : `<div class="empty">Nothing on the pumps yet.</div>`;

  // upcoming/in-progress NFL games with league starters in them
  const starters = box.matchups.flatMap(m => [m.home, m.away]).filter(Boolean)
    .flatMap(s => s.starters.map(p => ({...p, owner: s.teamId})));
  const events = {};
  starters.forEach(p => {
    const ev = S.nfl[p.live.gameId];
    if (!ev || ev.state === 'post') return;
    (events[ev.id] = events[ev.id] || {ev, players: []}).players.push(p);
  });
  const list = Object.values(events).sort((a, b) => a.ev.date - b.ev.date);
  let gamesHTML;
  if (!Object.keys(S.nfl).length) gamesHTML = `<div class="empty">NFL schedule unavailable right now.</div>`;
  else if (!list.length) gamesHTML = `<div class="empty">No league starters left to play this week.</div>`;
  else gamesHTML = list.map(({ev, players}) => `
    <div class="game">
      <div class="game-head"><span>${ev.state === 'in' ? '<span class="live-dot"></span>' : ''}${esc(ev.name)}</span>
        <span class="game-meta">${esc(ev.state === 'in' ? ev.detail : ev.when)}${ev.network ? ' · ' + esc(ev.network) : ''}${ev.odds && ev.state === 'pre' ? ' · ' + esc(ev.odds) : ''}</span></div>
      <div class="chips">${players.sort((a, b) => b.proj - a.proj).map(p =>
        `<span class="chip">${esc(shortName(p))} → <b>${esc(mgr(p.owner))}</b> <span class="muted">${ev.state === 'in' ? f1(p.pts) + ' pts' : 'proj ' + f1(p.proj)}</span></span>`).join('')}</div>
    </div>`).join('');

  return `
    <h2 class="section-title">${esc(T.headlinesTitle)}</h2>
    ${stamp()}
    <div class="card">${headHTML}</div>
    <h3 class="sub-title">${esc(T.nextUpTitle)}</h3>
    <div class="card">${gamesHTML}</div>`;
}

/* ---------------- Pick ---------------- */
function seriesLine(lg, a, b, beforeMp) {
  const gs = lg.schedule.filter(g => isPair(g) && isDone(g) && g.matchupPeriodId < beforeMp &&
    ((g.home.teamId === a && g.away.teamId === b) || (g.home.teamId === b && g.away.teamId === a)));
  if (!gs.length) return 'First meeting this season';
  const wa = gs.filter(g => winnerId(g) === a).length, wb = gs.length - wa;
  if (wa === wb) return `Season series split ${wa}–${wb}`;
  return `${mgr(wa > wb ? a : b)} leads the season series ${Math.max(wa, wb)}–${Math.min(wa, wb)}`;
}

function viewPick() {
  const lg = S.lg, box = S.boxes[lg.currentMp];
  if (!box) return `<div class="loading">Loading…</div>`;
  const open = box.matchups.filter(m => m.away && !isDone(m));
  if (!open.length) return `<h2 class="section-title">${esc(T.pickTitle)}</h2><div class="empty">This week is in the books. New picks when the next week starts.</div>`;

  const picks = open.map(m => {
    const p = winProb(m.home, m.away, m.winner);
    const fav = p >= .5 ? m.home : m.away, dog = fav === m.home ? m.away : m.home;
    return {m, fav, dog, conf: Math.max(p, 1 - p)};
  });
  const featured = picks.slice().sort((x, y) =>
    ((x.m.tier === 'WINNERS_BRACKET' ? 0 : 1) - (y.m.tier === 'WINNERS_BRACKET' ? 0 : 1)) || (x.conf - y.conf))[0];
  const {fav, dog, conf, m} = featured;
  const sF = teamStats(lg, fav.teamId), sD = teamStats(lg, dog.teamId);
  const seedF = lg.teams[fav.teamId].seed, seedD = lg.teams[dog.teamId].seed;
  const upset = m.tier === 'WINNERS_BRACKET' && seedF > seedD;

  return `
    <h2 class="section-title">${esc(T.pickTitle)}</h2>
    <div class="card pick-card">
      <div class="mu-tier">${esc(tierLabel(m.tier))} · ${esc(weekLabel(m.mp))}${upset ? ' · Upset special' : ''}</div>
      <div class="pick-big">${esc(mgr(fav.teamId))} over ${esc(mgr(dog.teamId))}</div>
      <ul class="pick-list">
        <li>Projected <b class="num">${f1(fav.proj)}</b> to <b class="num">${f1(dog.proj)}</b></li>
        <li>Last 3 weeks: ${esc(mgr(fav.teamId))} ${f1(sF.last3)} avg, ${esc(mgr(dog.teamId))} ${f1(sD.last3)} avg</li>
        <li>${esc(seriesLine(lg, fav.teamId, dog.teamId, m.mp))}</li>
      </ul>
      <p style="margin:12px 0 0">Confidence <span class="conf">${pct(conf)}</span></p>
    </div>
    <h3 class="sub-title">Every pick this week</h3>
    <div class="card">${picks.map(p => `
      <div class="mini-pick"><span><span class="tag ${p.m.tier === 'WINNERS_BRACKET' ? 'hot' : ''}">${esc(tierLabel(p.m.tier))}</span>
        &nbsp;<b>${esc(mgr(p.fav.teamId))}</b> over ${esc(mgr(p.dog.teamId))}</span><span class="conf">${pct(p.conf)}</span></div>`).join('')}
    </div>`;
}

/* ---------------- Week ---------------- */
function playerRow(p, bench) {
  const info = [p.pos, p.proAbbr, p.live.text, p.inj].filter(Boolean).join(' · ');
  return `<div class="pl ${bench ? 'bench' : ''}"><span class="slot">${SLOT[p.slot] || ''}</span>
    <span style="min-width:0"><div class="pname">${esc(p.name)}</div><div class="pinfo">${esc(info)}</div></span>
    <span class="ppts">${f1(p.pts)}<small>${f1(p.proj)}</small></span></div>`;
}
function lineup(s) {
  return `<div class="lineup">${s.starters.map(p => playerRow(p, false)).join('')}
    ${s.bench.length ? `<div class="bench-label">Bench</div>${s.bench.map(p => playerRow(p, true)).join('')}` : ''}</div>`;
}
function muCard(m) {
  const lg = S.lg, key = `${m.mp}-${m.id}`, open = S.open.has(key);
  const p = winProb(m.home, m.away, m.winner);
  const side = (s, isW) => {
    const t = lg.teams[s.teamId];
    return `<div class="mu-team ${isW ? 'winner' : ''}">${logo(t)}
      <span style="min-width:0"><div class="tname">${esc(mgr(s.teamId))}</div><div class="tsub">${esc(ownerNames(s.teamId))}${t && t.seed ? ' · #' + t.seed : ''} · ${t ? t.rec.wins + '-' + t.rec.losses : ''}</div></span>
      <span class="score"><span class="num">${f2(s.score)}</span><div class="proj">proj ${f1(s.proj)}</div></span></div>`;
  };
  if (!m.away) {
    return `<div class="card matchup" id="mu-${key}"><div class="mu-head"><div class="mu-tier">${esc(tierLabel(m.tier))} · Bye</div>${side(m.home, false)}</div></div>`;
  }
  return `<div class="card matchup ${open ? 'open' : ''}" id="mu-${key}">
    <button class="mu-head" data-toggle="${key}" aria-expanded="${open}">
      <div class="mu-tier">${esc(tierLabel(m.tier))}</div>
      ${side(m.home, m.winner === 'HOME')}${side(m.away, m.winner === 'AWAY')}
    </button>
    <button class="mu-foot" data-toggle="${key}"><span>${isDone(m) ? 'Final' : `Win chance ${pct(p)} / ${pct(1 - p)}`}</span><span>${open ? 'Hide lineups ▴' : 'Lineups ▾'}</span></button>
    ${open ? `<div class="lineups">${lineup(m.home)}${lineup(m.away)}</div>` : ''}
  </div>`;
}
function viewWeek() {
  const lg = S.lg;
  const mp = S.weekSel || lg.currentMp;
  const box = S.boxes[mp];
  const opts = [];
  for (let i = lg.currentMp; i >= 1; i--) opts.push(`<option value="${i}" ${i === mp ? 'selected' : ''}>${esc(weekLabel(i))}</option>`);
  const head = `<h2 class="section-title">${esc(weekLabel(mp))}</h2>
    <div class="controls"><select id="week-select" aria-label="Pick a week">${opts.join('')}</select>
    <span class="muted small">Tap a matchup for lineups. Big number = points, small = projection.</span></div>`;
  if (!box) {
    loadBox(mp).then(render).catch(() => { $('#view').innerHTML = head + `<div class="error">Couldn't load ${esc(weekLabel(mp))}.</div>`; });
    return head + `<div class="loading">Loading ${esc(weekLabel(mp))}…</div>`;
  }
  return head + `<div class="grid grid-2">${box.matchups.map(muCard).join('')}</div>`;
}

/* ---------------- Bracket ---------------- */
function slotFromSide(s) { return s ? {teamId: s.teamId, score: s.totalPoints} : null; }
function advancer(cell) {
  if (!cell) return {label: 'TBD'};
  if (cell.bye) return {teamId: cell.a.teamId};
  if (cell.winner) return {teamId: cell.winner};
  if (cell.a && cell.a.teamId && cell.b && cell.b.teamId) return {label: `Winner ${mgr(cell.a.teamId)} / ${mgr(cell.b.teamId)}`};
  return {label: 'TBD'};
}
function cellFromGame(g) {
  return {
    a: slotFromSide(g.home), b: slotFromSide(g.away), bye: !g.away,
    winner: isDone(g) && g.away ? winnerId(g) : null, live: !isDone(g)
  };
}
function bracketCols(lg, tier) {
  const cols = [];
  let prev = null;
  const first = lg.reg + 1, last = lg.reg + lg.rounds;
  for (let mp = first; mp <= last; mp++) {
    const gs = lg.schedule.filter(g => g.matchupPeriodId === mp && g.playoffTierType === tier);
    let cells;
    if (tier === 'WINNERS_BRACKET') {
      if (!prev) cells = gs.map(cellFromGame);
      else {
        cells = [];
        for (let i = 0; i < prev.length; i += 2) {
          const A = advancer(prev[i]), B = advancer(prev[i + 1]);
          const ids = [prev[i], prev[i + 1]].filter(Boolean).flatMap(c => [c.a, c.b]).filter(Boolean).map(s => s.teamId);
          const g = gs.find(x => [x.home, x.away].some(s => s && ids.includes(s.teamId)));
          cells.push(g ? cellFromGame(g) : {a: A, b: B, placeholder: true});
        }
      }
    } else {
      cells = gs.length ? gs.map(cellFromGame) : (prev ? prev.map(() => ({a: {label: 'TBD'}, b: {label: 'TBD'}, placeholder: true})) : []);
    }
    if (cells.length) cols.push({mp, cells});
    prev = cells.length ? cells : prev;
  }
  return cols;
}
function bTeam(s, cell) {
  if (!s) return `<div class="bteam tbd"><span class="seed"></span><span class="bn">BYE</span><span></span></div>`;
  if (!s.teamId) return `<div class="bteam tbd"><span class="seed"></span><span class="bn">${esc(s.label)}</span><span></span></div>`;
  const t = S.lg.teams[s.teamId];
  const showScore = !cell.placeholder && !cell.bye && (s.score > 0 || !cell.live);
  return `<div class="bteam ${cell.winner === s.teamId ? 'w' : ''}"><span class="seed">${t && t.seed ? t.seed : ''}</span>
    <span class="bn" title="${esc(ownerNames(s.teamId))}">${esc(mgr(s.teamId))}</span>
    <span class="num">${showScore ? f1(s.score) : ''}</span></div>`;
}
function bracketHTML(cols, withChamp) {
  if (!cols.length) return `<div class="empty">Bracket shows up once the playoffs are set.</div>`;
  let champ = '';
  if (withChamp) {
    const f = finalGame(S.lg);
    const c = f && isDone(f) ? winnerId(f) : null;
    champ = `<div class="champ"><div class="cup">🥤</div><div class="small" style="font-weight:800;text-transform:uppercase">${esc(T.championTitle)}</div>
      <div class="ct">${c ? esc(mgr(c)) : 'TBD'}</div></div>`;
  }
  return `<div class="bracket">${cols.map((col, i) => `
    <div class="round"><div class="round-title">${esc(withChamp ? weekLabel(col.mp) : `Round ${i + 1} · Week ${col.mp}`)}</div>
      ${col.cells.map(c => `<div class="bgame">${bTeam(c.a, c)}${c.bye ? bTeam(null, c) : bTeam(c.b, c)}</div>`).join('')}
    </div>`).join('')}${champ}</div>`;
}
function viewBracket() {
  const lg = S.lg;
  const playoffsStarted = lg.schedule.some(g => g.playoffTierType && g.playoffTierType !== 'NONE');
  if (!playoffsStarted) {
    const seeds = Object.values(lg.teams).filter(t => t.seed && t.seed <= lg.playoffTeams).sort((a, b) => a.seed - b.seed);
    return `<h2 class="section-title">${esc(T.bracketTab)}</h2>
      <p class="muted">Playoffs start ${esc(weekLabel(lg.reg + 1).toLowerCase())} (NFL week ${lg.reg + 1}). If the season ended today:</p>
      <div class="card"><table><thead><tr><th>Seed</th><th>Team</th><th>Manager</th><th class="r">Record</th></tr></thead><tbody>
      ${seeds.map(t => `<tr><td>${t.seed}</td><td><b>${esc(mgr(t.id))}</b></td><td>${esc(ownerNames(t.id))}</td><td class="r">${t.rec.wins}-${t.rec.losses}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  const place = bracketCols(lg, 'WINNERS_CONSOLATION_LADDER');
  const drip = bracketCols(lg, 'LOSERS_CONSOLATION_LADDER');
  return `<h2 class="section-title">${esc(T.bracketTab)}</h2>
    ${bracketHTML(bracketCols(lg, 'WINNERS_BRACKET'), true)}
    ${place.length ? `<h3 class="sub-title">${esc(T.placementGames)}</h3>${bracketHTML(place, false)}` : ''}
    ${drip.length ? `<h3 class="sub-title">${esc(T.toiletBowl)}</h3>${bracketHTML(drip, false)}` : ''}`;
}

/* ---------------- Winnings ---------------- */
// Match a hand-typed name (team, owner or nickname) to an owner id, if we can
function matchOwner(text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return null;
  for (const lg of allSeasons()) {
    for (const t of Object.values(lg.teams)) {
      const ids = t.owners.length ? t.owners : [t.owner];
      const names = [t.name, ...ids.map(id => personName(id, lg))];
      ids.forEach(id => { const m = lg.members[id]; if (m) names.push(`${m.firstName || ''} ${m.lastName || ''}`, m.displayName); });
      if (names.some(n => String(n || '').trim().toLowerCase() === q)) return t.owner;
    }
  }
  return null;
}

// Every finished season's payouts: ESPN seasons plus hand-entered ones
function payoutSeasons() {
  const out = [];
  allSeasons().forEach(lg => {
    const sm = seasonSummary(lg);
    out.push({season: lg.season, size: lg.size, rows: payoutsFor(lg.season, lg.size).map(p => {
      const id = sm[p.key];
      return {...p, owner: id ? lg.teams[id].owner : null, name: id ? mgr(id, lg) : ''};
    })});
  });
  const apiYears = new Set(out.map(s => s.season));
  (CFG.manualHistory || []).filter(h => !apiYears.has(h.season)).forEach(h => {
    const size = S.lg.size;
    out.push({season: h.season, size, manual: true, rows: payoutsFor(h.season, size).map(p => {
      const text = (h[p.key] || '').trim();
      return {...p, owner: matchOwner(text), name: text};
    })});
  });
  return out.sort((a, b) => b.season - a.season);
}

// Who's on the hook for each punishment this season
function punishmentsHTML(lg, sm) {
  const list = (CFG.winnings && CFG.winnings.punishments) || [];
  if (!list.length) return `<div class="empty">Punishments to be announced.</div>`;
  const regDone = lg.currentMp > lg.reg || seasonOver(lg);
  const ids = Object.values(lg.teams);
  const regLast = regDone ? ids.find(t => t.seed === lg.size) : null;
  // until it's settled, show who's currently at the bottom of the standings
  const regNow = ids.slice().sort((a, b) => (a.rec.wins - b.rec.wins) || (a.rec.pointsFor - b.rec.pointsFor))[0];
  return `<div class="grid grid-2">${list.map(p => {
    let who = '', note = '';
    if (p.who === 'regSeasonLast') {
      if (regLast) { who = regLast.id; note = `Last in the ${lg.season} regular season (${regLast.rec.wins}-${regLast.rec.losses})`; }
      else if (regNow) note = `Currently last: ${mgr(regNow.id)} (${regNow.rec.wins}-${regNow.rec.losses}). Settled after ${weekLabel(lg.reg)}.`;
    } else if (p.who === 'finalLast') {
      if (sm.lastPlace) { who = sm.lastPlace; note = `Last in the ${lg.season} final standings`; }
      else note = `Decided by the final standings once ${T.toiletBowl} is over.`;
    }
    return `<div class="card pad punish ${who ? 'decided' : ''}">
      <div class="punish-title">${esc(p.title)}</div>
      <p style="margin:2px 0 10px">${esc(p.description || '')}</p>
      <div class="small muted" style="text-transform:uppercase;font-weight:800;letter-spacing:.5px">On the hook</div>
      <div class="punish-who">${who ? esc(mgr(who)) : 'TBD'}</div>
      ${note ? `<div class="small muted">${esc(note)}</div>` : ''}
    </div>`;
  }).join('')}</div>`;
}

function viewWinnings() {
  const lg = S.lg, w = CFG.winnings || {};
  const buyIn = buyInFor(lg.season);
  const pot = buyIn * lg.size;
  const sm = seasonSummary(lg);
  const rows = payoutsFor(lg.season, lg.size).map(p => {
    const who = sm[p.key];
    return `<tr><td><b>${esc(p.label)}</b> <span class="muted small">${p.percent}%</span></td><td class="r num">${money(p.amount)}</td><td>${who ? esc(mgr(who)) : '<span class="muted">TBD</span>'}</td></tr>`;
  }).join('');

  const loading = S.historyState !== 'done';
  let moneyHTML = '', pastHTML = '';
  if (!loading) {
    const seasons = payoutSeasons();
    // all-time money, per owner (or per typed name when it can't be matched)
    const tally = {};
    Object.values(lg.teams).forEach(t => { tally[t.owner] = {key: t.owner, owner: t.owner, won: 0, places: {}}; });
    seasons.forEach(s => s.rows.forEach(r => {
      if (!r.owner && !r.name) return;
      const k = r.owner || 'name:' + r.name.toLowerCase();
      const row = tally[k] = tally[k] || {key: k, owner: r.owner, label: r.name, won: 0, places: {}};
      row.won += r.amount;
      row.places[r.key] = (row.places[r.key] || 0) + 1;
    }));
    const keys = ((w.payouts) || []).map(p => p.key);
    const board = Object.values(tally).sort((a, b) => (b.won - a.won) || String(a.label || ownerTeamName(a.owner)).localeCompare(String(b.label || ownerTeamName(b.owner))));
    const medals = ['🥇', '🥈', '🥉'];
    moneyHTML = `<h3 class="sub-title">All-time winnings</h3>
      <div class="card table-wrap"><table><thead><tr><th>Team</th>${keys.map((k, i) => `<th class="r">${medals[i] || esc(k)}</th>`).join('')}<th class="r">Won</th></tr></thead><tbody>
        ${board.map(r => `<tr><td><b>${esc(r.owner ? ownerTeamName(r.owner) : r.label)}</b></td>${keys.map(k => `<td class="r">${r.places[k] || 0}</td>`).join('')}<td class="r num"><b>${money(r.won)}</b></td></tr>`).join('')}
      </tbody></table></div>`;
    const done = seasons.filter(s => s.rows.some(r => r.name));
    const counted = done.map(s => s.season).sort();
    moneyHTML += `<p class="small muted">Counts ${counted.length ? counted.join(', ') : 'no finished seasons yet'}. Each season pays out of its own buy-in. Older seasons count once they're filled in.</p>`;
    pastHTML = done.length ? `<h3 class="sub-title">Payouts by season</h3>
      <div class="card table-wrap"><table class="wrap-cells"><thead><tr><th>Season</th>${((w.payouts) || []).map(p => `<th>${esc(p.label)}</th>`).join('')}</tr></thead><tbody>
        ${done.map(s => `<tr><td><b>${s.season}</b><div class="small muted">${money(buyInFor(s.season))} buy-in</div></td>
          ${s.rows.map(r => `<td>${r.name ? `${esc(r.name)}<div class="small muted num">${money(r.amount)}</div>` : '<span class="muted">—</span>'}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>` : '';
  }

  return `<h2 class="section-title">${esc(T.winningsTitle)}</h2>
    <div class="kv" style="margin-bottom:14px">
      <div><span>${lg.season} buy-in (cash)</span><b>${money(buyIn)}</b></div>
      <div><span>Teams</span><b>${lg.size}</b></div>
      <div><span>Total pot</span><b>${money(pot)}</b></div>
    </div>
    <div class="card table-wrap"><table><thead><tr><th>Prize</th><th class="r">Payout</th><th>${lg.season} winner</th></tr></thead><tbody>${rows}</tbody></table></div>
    <h3 class="sub-title">Punishments</h3>
    ${punishmentsHTML(lg, sm)}
    ${loading ? `<div class="loading">Counting the register…</div>` : moneyHTML + pastHTML}`;
}

/* ---------------- Managers ---------------- */
function allSeasons() {
  return [S.lg, ...Object.values(S.history)].sort((a, b) => b.season - a.season);
}
function ownerAllTime() {
  const rows = {};
  allSeasons().forEach(lg => {
    const sm = seasonSummary(lg);
    Object.values(lg.teams).forEach(t => {
      const r = rows[t.owner] = rows[t.owner] || {owner: t.owner, seasons: 0, w: 0, l: 0, t: 0, pf: 0, titles: 0, playoffs: 0, lg};
      r.seasons++; r.w += t.rec.wins; r.l += t.rec.losses; r.t += t.rec.ties || 0; r.pf += t.rec.pointsFor || 0;
      if (sm.champion === t.id) r.titles++;
      if (t.seed && t.seed <= lg.playoffTeams && (lg.currentMp > lg.reg || sm.done)) r.playoffs++;
    });
  });
  return rows;
}
function h2hFor(owner) {
  const res = {};
  allSeasons().forEach(lg => {
    const ownerOf = id => lg.teams[id] && lg.teams[id].owner;
    lg.schedule.filter(g => isPair(g) && isDone(g)).forEach(g => {
      const ho = ownerOf(g.home.teamId), ao = ownerOf(g.away.teamId);
      if (ho !== owner && ao !== owner) return;
      const opp = ho === owner ? ao : ho;
      const r = res[opp] = res[opp] || {w: 0, l: 0};
      if ((ho === owner && g.winner === 'HOME') || (ao === owner && g.winner === 'AWAY')) r.w++; else r.l++;
    });
  });
  return res;
}
function viewManagers() {
  const lg = S.lg;
  const all = S.historyState === 'done' ? ownerAllTime() : null;
  const teams = Object.values(lg.teams).sort((a, b) => (a.seed || 99) - (b.seed || 99));
  return `<h2 class="section-title">${esc(T.managersTab)}</h2>
    <div class="grid grid-2">${teams.map(t => {
      const st = teamStats(lg, t.id);
      const bios = (t.owners.length ? t.owners : [t.owner]).map(id => CFG.managers && CFG.managers[id] && CFG.managers[id].bio).filter(Boolean);
      const at = all && all[t.owner];
      const open = S.mgrOpen.has(t.owner);
      let h2h = '';
      if (open && S.historyState === 'done') {
        const h = h2hFor(t.owner);
        h2h = `<table class="h2h"><thead><tr><th>Vs</th><th class="r">W-L</th></tr></thead><tbody>${Object.entries(h)
          .sort((a, b) => (b[1].w - b[1].l) - (a[1].w - a[1].l))
          .map(([o, r]) => `<tr><td>${esc(ownerTeamName(o))}</td><td class="r num">${r.w}-${r.l}</td></tr>`).join('')}</tbody></table>`;
      } else if (open) h2h = `<div class="muted small">Loading history…</div>`;
      return `<div class="card pad">
        <div class="mgr-head">${logo(t)}<div style="min-width:0"><div class="mgr-name">${esc(mgr(t.id))}</div>
          <div class="tsub">${esc(ownerNames(t.id))}${t.seed ? ' · #' + t.seed + ' seed' : ''}</div></div></div>
        <div class="stats">
          <div class="stat"><b>${t.rec.wins}-${t.rec.losses}</b><span>Record</span></div>
          <div class="stat"><b>${f1(t.rec.pointsFor)}</b><span>Points</span></div>
          <div class="stat"><b>${f1(st.avg)}</b><span>Avg</span></div>
          <div class="stat"><b>${st.apW}-${st.apL}</b><span>All-play</span></div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div class="form" title="Last 5">${st.form.map(r => `<i class="${r}">${r}</i>`).join('')}</div>
          <span class="small muted">High ${f1(st.high)} · Low ${f1(st.low)}</span>
        </div>
        ${at ? `<div class="small" style="margin-top:8px"><b>All-time:</b> ${at.w}-${at.l} · ${at.titles} title${at.titles === 1 ? '' : 's'} · ${at.seasons} season${at.seasons === 1 ? '' : 's'} on file</div>` : ''}
        <p class="bio ${bios.length ? '' : 'muted'}">${bios.length ? esc(bios.join(' ')) : 'Bio coming soon.'}</p>
        <button class="more" data-mgr="${esc(t.owner)}">${open ? 'Hide head-to-head ▴' : 'Head-to-head ▾'}</button>
        ${h2h}
      </div>`;
    }).join('')}</div>`;
}

/* ---------------- History ---------------- */
function records() {
  const games = [];
  // consolation games don't count toward records (people tank them)
  allSeasons().forEach(lg => lg.schedule.filter(g => isPair(g) && isDone(g) &&
    ['NONE', 'WINNERS_BRACKET'].includes(g.playoffTierType || 'NONE')).forEach(g => games.push({g, lg})));
  if (!games.length) return [];
  const sides = games.flatMap(({g, lg}) => [
    {lg, mp: g.matchupPeriodId, id: g.home.teamId, s: g.home.totalPoints},
    {lg, mp: g.matchupPeriodId, id: g.away.teamId, s: g.away.totalPoints}]);
  const hi = sides.reduce((a, b) => b.s > a.s ? b : a);
  const lo = sides.reduce((a, b) => b.s < a.s ? b : a);
  const margin = x => Math.abs(x.g.home.totalPoints - x.g.away.totalPoints);
  const blow = games.reduce((a, b) => margin(b) > margin(a) ? b : a);
  const close = games.reduce((a, b) => margin(b) < margin(a) ? b : a);
  const seasonTeams = allSeasons().flatMap(lg => Object.values(lg.teams).map(t => ({lg, t})));
  const mostPF = seasonTeams.reduce((a, b) => (b.t.rec.pointsFor > a.t.rec.pointsFor ? b : a));
  const mostW = seasonTeams.reduce((a, b) => (b.t.rec.wins > a.t.rec.wins ? b : a));
  const gl = x => `${mgr(winnerId(x.g), x.lg)} over ${mgr(loserId(x.g), x.lg)} · ${x.lg.season} ${weekLabel(x.g.matchupPeriodId, x.lg)}`;
  return [
    {l: 'Highest score', v: f2(hi.s), w: `${mgr(hi.id, hi.lg)} · ${hi.lg.season} ${weekLabel(hi.mp, hi.lg)}`},
    {l: 'Lowest score', v: f2(lo.s), w: `${mgr(lo.id, lo.lg)} · ${lo.lg.season} ${weekLabel(lo.mp, lo.lg)}`},
    {l: 'Biggest blowout', v: f2(margin(blow)), w: gl(blow)},
    {l: 'Closest game', v: f2(margin(close)), w: gl(close)},
    {l: 'Most points, season', v: f1(mostPF.t.rec.pointsFor), w: `${mgr(mostPF.t.id, mostPF.lg)} · ${mostPF.lg.season}`},
    {l: 'Most wins, season', v: mostW.t.rec.wins, w: `${mgr(mostW.t.id, mostW.lg)} · ${mostW.lg.season}`}
  ];
}
function viewHistory() {
  const loading = S.historyState !== 'done';
  const recs = loading ? [] : records();
  const all = loading ? {} : ownerAllTime();
  const allRows = Object.values(all).sort((a, b) => (b.titles - a.titles) || ((b.w / (b.w + b.l || 1)) - (a.w / (a.w + a.l || 1))));
  const seasonCards = allSeasons().map(lg => {
    const s = seasonSummary(lg);
    const n = id => id ? esc(mgr(id, lg)) : '<span class="muted">TBD</span>';
    return `<div class="card season"><h3>${lg.season}${s.done ? '' : ' <span class="tag">In progress</span>'}</h3><dl>
      <dt>Champion</dt><dd>${n(s.champion)}</dd>
      <dt>Runner-up</dt><dd>${n(s.runnerUp)}</dd>
      <dt>3rd place</dt><dd>${n(s.thirdPlace)}</dd>
      <dt>Reg. season #1</dt><dd>${n(s.regSeason)}</dd>
      <dt>Most points</dt><dd>${n(s.mostPoints)}</dd>
      <dt>Last place</dt><dd>${n(s.lastPlace)}</dd></dl></div>`;
  });
  const apiYears = new Set(allSeasons().map(l => l.season));
  const manual = (CFG.manualHistory || []).filter(h => !apiYears.has(h.season)).sort((a, b) => b.season - a.season).map(h => {
    const v = x => x ? esc(x) : '<span class="muted">—</span>';
    return `<div class="card season"><h3>${h.season}</h3><dl>
      <dt>Champion</dt><dd>${v(h.champion)}</dd><dt>Runner-up</dt><dd>${v(h.runnerUp)}</dd><dt>3rd place</dt><dd>${v(h.thirdPlace)}</dd><dt>Last place</dt><dd>${v(h.lastPlace)}</dd></dl>
      ${h.note ? `<p class="small" style="margin:8px 0 0">${esc(h.note)}</p>` : ''}</div>`;
  });
  return `<h2 class="section-title">${esc(T.historyTab)}</h2>
    ${loading ? `<div class="loading">Digging through old receipts…</div>` : `
    <h3 class="sub-title">League records</h3>
    <div class="grid grid-3">${recs.map(r => `<div class="card rec"><div class="rl">${esc(r.l)}</div><div class="rv">${esc(r.v)}</div><div class="rw">${esc(r.w)}</div></div>`).join('')}</div>
    <h3 class="sub-title">All-time standings</h3>
    <div class="card table-wrap"><table><thead><tr><th>Team</th><th class="r">Seasons</th><th class="r">W-L</th><th class="r">Win %</th><th class="r">Points</th><th class="r">Playoffs</th><th class="r">Titles</th></tr></thead><tbody>
      ${allRows.map(r => `<tr><td><b>${esc(ownerTeamName(r.owner))}</b></td><td class="r">${r.seasons}</td><td class="r num">${r.w}-${r.l}</td>
        <td class="r num">${(r.w / ((r.w + r.l) || 1) * 100).toFixed(0)}%</td><td class="r num">${f1(r.pf)}</td><td class="r">${r.playoffs}</td><td class="r">${r.titles ? '🥤'.repeat(r.titles) : '0'}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">ESPN only shares the seasons this league had public, so stats cover ${[...apiYears].sort().join(', ')}. Older seasons are filled in by hand below.</p>`}
    <h3 class="sub-title">Season by season</h3>
    <div class="grid grid-3">${seasonCards.join('')}${manual.join('')}</div>`;
}

/* ---------------- Rules ---------------- */
function viewRules() {
  const lg = S.lg, st = lg.settings;
  const counts = (st.rosterSettings && st.rosterSettings.lineupSlotCounts) || {};
  const lineupTxt = SLOT_ORDER.filter(id => counts[id] > 0).map(id => `${counts[id]} ${SLOT[id]}`).join(', ');
  const benchN = counts[20] || 0;
  const items = (st.scoringSettings && st.scoringSettings.scoringItems) || [];
  const rec = items.find(i => i.statId === 53);
  const recPts = rec ? rec.points : 0;
  const scoring = recPts >= 1 ? 'PPR' : recPts > 0 ? 'Half PPR' : 'Standard';
  const acq = st.acquisitionSettings || {};
  const waivers = acq.isUsingAcquisitionBudget ? `FAAB ($${acq.acquisitionBudget})` : 'Waiver priority';
  const dl = st.tradeSettings && st.tradeSettings.deadlineDate;
  const draft = st.draftSettings || {};
  const kv = [
    ['Teams', lg.size], ['Scoring', scoring], ['Starting lineup', lineupTxt], ['Bench', benchN],
    ['Regular season', `${lg.reg} weeks`], ['Playoffs', `${lg.playoffTeams} teams, weeks ${lg.reg + 1}–${lg.reg + lg.rounds}`],
    ['Waivers', waivers], ['Trade deadline', dl ? new Date(dl).toLocaleDateString([], {month: 'short', day: 'numeric'}) : 'None'],
    ['Draft', `${draft.type ? draft.type[0] + draft.type.slice(1).toLowerCase() : '—'}${draft.date ? ' · ' + new Date(draft.date).toLocaleDateString([], {month: 'short', day: 'numeric', year: 'numeric'}) : ''}`],
    ['Entry fee', money(st.financeSettings && st.financeSettings.entryFee)]
  ];
  const rules = CFG.rules || [];
  return `<h2 class="section-title">${esc(T.rulesTab)}</h2>
    <h3 class="sub-title">Straight from ESPN</h3>
    <div class="kv">${kv.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <h3 class="sub-title">League rules</h3>
    ${rules.length ? `<div class="grid">${rules.map(r => `<div class="card pad rule"><h4>${esc(r.title)}</h4><p>${esc(r.body)}</p></div>`).join('')}</div>`
      : `<div class="empty">League rules coming soon.</div>`}`;
}

/* ---------------- Donut Watch ----------------
   League rule: a starter who finishes at 0 or below means a beer.
   - "donut": game is final and points <= 0. Byes and empty slots count once the week is over.
   - "watch": game in progress and points <= 0 */
function donutsForSide(side, over) {
  const out = [];
  side.starters.forEach(p => {
    const st = p.live.state;
    // ESPN only knows a player's current NFL team, so a traded player can look like he was on bye.
    // Anyone with points played, whatever the schedule says.
    if (p.pts > 0) return;
    if (st === 'bye') { if (over) out.push({...p, level: 'donut', why: 'NFL bye'}); }
    else if (st === 'post' && p.pts <= 0) out.push({...p, level: 'donut', why: p.pts < 0 ? 'Negative' : 'Final'});
    else if (st === 'in' && p.pts <= 0) out.push({...p, level: 'watch', why: p.live.text});
  });
  if (!over) return out;
  const counts = (S.lg.settings.rosterSettings && S.lg.settings.rosterSettings.lineupSlotCounts) || {};
  Object.entries(counts).forEach(([slot, n]) => {
    slot = +slot;
    if (slot === 20 || slot === 21 || !n) return;
    const have = side.starters.filter(p => p.slot === slot).length;
    for (let i = have; i < n; i++) out.push({name: 'Empty slot', pos: '', proAbbr: '', slot, pts: 0, level: 'donut', why: 'Nobody started'});
  });
  return out;
}
function donutsForBox(box) {
  const over = weekFinal(box.sp, box.mp);
  return box.matchups.flatMap(m => [m.home, m.away]).filter(Boolean)
    .map(side => ({teamId: side.teamId, list: donutsForSide(side, over)}));
}

// Confirmed donuts for every finished week this season. Older weeks are cached in the browser.
async function loadDonutHistory() {
  const cur = S.lg.currentMp;
  if (S.donutHist && S.donutHist.cur === cur) return;
  S.donutHist = {state: 'loading', weeks: {}, cur};
  const weeks = [];
  for (let mp = 1; mp < cur; mp++) weeks.push(mp);
  const key = mp => `zrc-donuts-v2-${S.season}-${mp}`;
  const todo = [];
  weeks.forEach(mp => {
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(key(mp))); } catch (e) { /* ignore */ }
    if (cached) S.donutHist.weeks[mp] = cached; else todo.push(mp);
  });
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async mp => {
      try {
        const box = await loadBox(mp);
        const rows = donutsForBox(box).flatMap(t => t.list.filter(d => d.level === 'donut')
          .map(d => ({teamId: t.teamId, name: d.name, pos: d.pos, slot: d.slot, pts: d.pts, why: d.why})));
        S.donutHist.weeks[mp] = rows;
        // weeks two or more back are settled (stat corrections are done), so keep them
        if (mp <= cur - 2) { try { localStorage.setItem(key(mp), JSON.stringify(rows)); } catch (e) { /* storage full */ } }
      } catch (e) { /* skip a week that fails to load */ }
    }));
  }
  S.donutHist.state = 'done';
  if (S.tab === 'donut') render();
}

function donutChip(d) {
  const icon = d.level === 'donut' ? '🍩' : '👀';
  const who = d.name === 'Empty slot' ? `Empty ${SLOT[d.slot] || ''} slot` : `${shortName(d)} (${d.pos || SLOT[d.slot] || ''}${d.proAbbr ? ', ' + d.proAbbr : ''})`;
  return `<div class="donut-row ${d.level}"><span class="donut-ico">${icon}</span>
    <span style="min-width:0"><b>${esc(who)}</b><div class="small muted">${esc(d.level === 'donut' ? (d.why === 'Final' ? 'Game final' : d.why) : d.why)}</div></span>
    <span class="num">${f1(d.pts)}</span></div>`;
}

function viewDonut() {
  const lg = S.lg, box = S.boxes[lg.currentMp];
  if (!box) return `<div class="loading">Loading…</div>`;
  const teams = donutsForBox(box).map(t => ({...t,
    donuts: t.list.filter(d => d.level === 'donut').length,
    watch: t.list.filter(d => d.level === 'watch').length}));
  teams.sort((a, b) => (b.donuts - a.donuts) || (b.watch - a.watch) || mgr(a.teamId).localeCompare(mgr(b.teamId)));
  const totD = sum(teams.map(t => t.donuts)), totW = sum(teams.map(t => t.watch));

  const safe = teams.filter(t => !t.list.length);
  const safeCard = safe.length ? `<div class="card pad donut-card safe">
      <div class="donut-safe" style="padding:0 0 4px">✅ ${esc(T.donutSafe || 'Safe from donut watch')}</div>
      ${safe.map(t => `<div class="donut-row safe-row"><span class="donut-ico">✅</span>
        <span style="min-width:0"><b>${esc(mgr(t.teamId))}</b> <span class="small muted">${esc(ownerNames(t.teamId))}</span></span><span></span></div>`).join('')}
    </div>` : '';
  const cards = teams.filter(t => t.list.length).map(t => {
    const status = t.donuts ? `<span class="tag hot">${t.donuts} donut${t.donuts > 1 ? 's' : ''} · ${'🍺'.repeat(t.donuts)}</span>`
      : t.watch ? `<span class="tag watch-tag">On watch</span>` : '';
    return `<div class="card pad donut-card ${t.donuts ? 'has-donut' : t.watch ? 'has-watch' : 'safe'}">
      <div class="donut-head"><div style="min-width:0"><div class="tname">${esc(mgr(t.teamId))}</div><div class="tsub">${esc(ownerNames(t.teamId))}</div></div>${status}</div>
      ${t.list.length ? t.list.map(donutChip).join('') : `<div class="donut-safe">✅ ${esc(T.donutSafe || 'Safe from donut watch')}</div>`}
    </div>`;
  }).join('');

  // Hall of Shame: finished weeks plus this week's confirmed donuts
  const hist = S.donutHist || {state: 'idle', weeks: {}};
  const all = [];
  Object.entries(hist.weeks).forEach(([mp, rows]) => rows.forEach(r => all.push({...r, mp: +mp})));
  teams.forEach(t => t.list.filter(d => d.level === 'donut').forEach(d => all.push({teamId: t.teamId, name: d.name, pos: d.pos, slot: d.slot, pts: d.pts, why: d.why, mp: lg.currentMp})));
  const beers = {};
  Object.keys(lg.teams).forEach(id => { beers[id] = 0; });
  all.forEach(r => { beers[r.teamId] = (beers[r.teamId] || 0) + 1; });
  const board = Object.entries(beers).sort((a, b) => (b[1] - a[1]) || mgr(+a[0]).localeCompare(mgr(+b[0])));
  const log = all.slice().sort((a, b) => (b.mp - a.mp) || mgr(a.teamId).localeCompare(mgr(b.teamId)));
  const hallLoading = hist.state !== 'done';

  return `<h2 class="section-title">${esc(T.donutTab || 'Donut Watch')}</h2>
    ${stamp()}
    <div class="donut-summary card pad">
      <div><b class="num">${totD}</b><span>Donut${totD === 1 ? '' : 's'} this week</span></div>
      <div><b class="num">${totW}</b><span>On watch now</span></div>
      <div><b>${totD ? '🍺'.repeat(Math.min(totD, 12)) : '—'}</b><span>Beers owed</span></div>
    </div>
    <p class="small muted">🍩 = finished at 0 or below (byes and empty slots count once the week is over). 👀 = game in progress and still at 0 or below. Only starters count.</p>
    <div class="grid grid-2">${cards}${safeCard}</div>

    <h3 class="sub-title">${esc(T.hallOfShame || 'Donut Hall of Shame')} · ${lg.season}</h3>
    ${hallLoading ? `<div class="loading">Counting empty cups from past weeks…</div>` : ''}
    <div class="grid grid-2">
      <div class="card table-wrap"><table><thead><tr><th>Team</th><th class="r">Beers</th></tr></thead><tbody>
        ${board.map(([id, n]) => `<tr><td><b>${esc(mgr(+id))}</b></td><td class="r">${n ? '🍺 × ' + n : '0'}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="card table-wrap">${log.length ? `<table class="wrap-cells"><thead><tr><th>Week</th><th>Team</th><th>Player</th><th class="r">Pts</th></tr></thead><tbody>
        ${log.map(r => `<tr><td>${esc(weekLabel(r.mp).replace('Playoff Round ', 'Rd ').replace('Week ', 'Wk '))}</td><td>${esc(mgr(r.teamId))}</td>
          <td>${esc(r.name === 'Empty slot' ? 'Empty ' + (SLOT[r.slot] || '') + ' slot' : r.name)}${r.why === 'NFL bye' ? ' <span class="muted small">(bye)</span>' : ''}</td><td class="r num">${f1(r.pts)}</td></tr>`).join('')}
      </tbody></table>` : `<div class="empty" style="border:0">No donuts yet this season.</div>`}</div>
    </div>`;
}

/* ---------------- Parlay ----------------
   League rule: each week's lowest scorer places a parlay the following week, one leg per team.
   Who places it and what it cost come from ESPN. Legs, odds and results come from the league's
   Google Sheet (see parlay-sheet/), which is the permanent record. */
const PL = {state: 'idle', rows: {}, editing: false, key: null, draft: null, base: null, saving: false, msg: '', error: ''};
const RESULT_TXT = {hit: 'Hit', miss: 'Miss', void: 'Void'};
const pcfg = () => CFG.parlay || {};
const stake = () => pcfg().stake || 10;
const oddsTxt = o => o === null || o === undefined ? '—' : (o > 0 ? '+' : '') + Number(o).toLocaleString();
const cash = n => n === null || n === undefined ? '—' : '$' + Number(n).toLocaleString([], {minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2});
const payoutFromOdds = o => !o ? null : Math.round(stake() * (o > 0 ? 1 + o / 100 : 1 + 100 / -o) * 100) / 100;
const store = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
};

// One entry per finished fantasy week: the lowest scorer, who places the next week's parlay
function parlayWeeks() {
  const out = [];
  allSeasons().forEach(lg => {
    for (let mp = 1; mp <= lg.reg + lg.rounds; mp++) {
      const games = lg.schedule.filter(g => g.matchupPeriodId === mp);
      const pairs = games.filter(isPair);
      if (!pairs.length || !pairs.every(isDone)) continue;
      const low = games.flatMap(g => [g.home, g.away]).filter(Boolean).reduce((a, b) => b.totalPoints < a.totalPoints ? b : a);
      out.push({key: `${lg.season}-${mp + 1}`, lg, season: lg.season, week: mp + 1, lowWeek: mp,
        teamId: low.teamId, owner: lg.teams[low.teamId].owner, score: low.totalPoints});
    }
  });
  return out.sort((a, b) => (b.season - a.season) || (b.week - a.week));
}

function parlayStatus(p, size) {
  const legs = p ? Object.entries(p.legs || {}).map(([owner, l]) => ({owner, ...l})) : [];
  const settled = legs.filter(l => l.result);
  const misses = legs.filter(l => l.result === 'miss');
  const hits = legs.filter(l => l.result === 'hit');
  const done = settled.length >= size;
  let state = 'none', text = 'No legs entered';
  if (done && !misses.length && hits.length) { state = 'hit'; text = 'Hit!'; }
  else if (misses.length) { state = 'lost'; text = done ? `Lost by ${misses.length} leg${misses.length > 1 ? 's' : ''}` : 'Lost'; }
  else if (done) { state = 'void'; text = 'Voided'; }
  else if (legs.some(l => l.bet || l.result)) { state = 'open'; text = `${settled.length} of ${size} legs settled`; }
  return {state, text, done, misses};
}

async function parlayFetch(body) {
  // text/plain keeps this a simple request, which is what Apps Script accepts from other sites
  const r = await fetch(pcfg().apiUrl, body
    ? {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify(body)}
    : {credentials: 'omit', cache: 'no-store'});
  if (!r.ok) throw new Error('The parlay sheet did not answer.');
  return r.json();
}
function setParlays(list) {
  PL.rows = {};
  (list || []).forEach(p => { PL.rows[p.id] = p; });
}
async function loadParlays() {
  if (!pcfg().apiUrl) { PL.state = 'off'; return; }
  if (PL.saving) return;
  try {
    const d = await parlayFetch();
    if (!d.ok) throw new Error(d.error);
    if (!PL.saving) setParlays(d.parlays);
    PL.state = 'done';
  } catch (e) {
    if (PL.state !== 'done') PL.state = 'error'; // keep the last good copy on screen
  }
  if (S.tab === 'parlay') render();
}

function teamWho(owner) {
  return `<b>${esc(ownerTeamName(owner))}</b> <span class="small muted">${esc(personName(owner))}</span>`;
}
function legRows(p, lg) {
  return Object.values(lg.teams).sort((a, b) => a.name.localeCompare(b.name)).map(t => {
    const l = (p && p.legs && p.legs[t.owner]) || {};
    return `<div class="leg"><span style="min-width:0"><b>${esc(t.name)}</b> <span class="small muted">${esc(ownerNames(t.id, lg))}</span>
      <div class="${l.bet ? '' : 'muted'}">${l.bet ? esc(l.bet) : 'No leg yet'}</div></span>
      <span class="tag leg-${esc(l.result || 'open')}">${RESULT_TXT[l.result] || (l.bet ? 'Pending' : '—')}</span></div>`;
  }).join('');
}
function oddsRow(p, size) {
  const pay = p ? p.payout ?? payoutFromOdds(p.odds) : null;
  return `<div class="kv parlay-kv">
    <div><span>Bet</span><b>${cash(stake())}</b></div>
    <div><span>Total odds</span><b>${oddsTxt(p && p.odds)}</b></div>
    <div><span>Pays if it hits</span><b>${cash(pay)}</b></div>
    <div><span>Each member's share</span><b>${pay === null ? '—' : cash(Math.floor(pay / size * 100) / 100)}</b></div></div>`;
}

function openParlayForm(key) {
  const p = PL.rows[key] || {};
  const d = {legs: {}, odds: p.odds ? oddsTxt(p.odds) : '', payout: p.payout ?? ''};
  const w = parlayWeeks().find(x => x.key === key);
  Object.values(w.lg.teams).forEach(t => {
    const l = (p.legs && p.legs[t.owner]) || {};
    d.legs[t.owner] = {bet: l.bet || '', result: l.result || ''};
  });
  Object.assign(PL, {editing: true, key, draft: d, base: JSON.parse(JSON.stringify(d)), msg: '', error: ''});
  drawParlay();
}
// Redraw even while the form is open (the minute refresh leaves an open form alone)
function drawParlay() {
  const f = document.getElementById('parlay-form');
  if (f) f.remove();
  render();
}

function parlayForm(weeks) {
  const w = weeks.find(x => x.key === PL.key), d = PL.draft;
  const teams = Object.values(w.lg.teams).sort((a, b) => a.name.localeCompare(b.name));
  const me = store.get('zrc-me');
  return `<form id="parlay-form" class="card pad" autocomplete="off">
    <div class="form-grid">
      <label>Parlay week<select id="pl-week">${weeks.map(x => `<option value="${x.key}" ${x.key === PL.key ? 'selected' : ''}>${x.season} Week ${x.week}</option>`).join('')}</select></label>
      <label>Entered by<select id="pl-me"><option value="">Pick your team</option>${Object.values(S.lg.teams).sort((a, b) => a.name.localeCompare(b.name)).map(t =>
        `<option value="${esc(t.owner)}" ${t.owner === me ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
      <label>League passcode<input id="pl-pass" type="password" value="${esc(store.get('zrc-pass'))}" autocomplete="off"></label>
    </div>
    <p class="small muted">Placed by ${esc(mgr(w.teamId, w.lg))}. Fill in only what you know; other people's legs stay as they are.</p>
    ${teams.map(t => `<div class="leg-edit"><div><b>${esc(t.name)}</b> <span class="small muted">${esc(ownerNames(t.id, w.lg))}</span></div>
      <input data-leg="${esc(t.owner)}" data-f="bet" maxlength="140" placeholder="Bet" aria-label="Bet for ${esc(t.name)}" value="${esc(d.legs[t.owner].bet)}">
      <select data-leg="${esc(t.owner)}" data-f="result" aria-label="Result for ${esc(t.name)}">${[['', 'Pending'], ['hit', 'Hit'], ['miss', 'Miss'], ['void', 'Push / void']].map(([v, l]) =>
        `<option value="${v}" ${d.legs[t.owner].result === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}
    <div class="form-grid">
      <label>Total odds<input id="pl-odds" placeholder="+25000" value="${esc(d.odds)}"></label>
      <label>Payout if it hits ($)<input id="pl-payout" inputmode="decimal" placeholder="Fills in from the odds" value="${esc(d.payout)}"></label>
    </div>
    <div class="error" id="pl-error" ${PL.error ? '' : 'hidden'}>${esc(PL.error)}</div>
    <div class="form-actions"><button type="submit" class="btn" ${PL.saving ? 'disabled' : ''}>${PL.saving ? 'Saving…' : 'Save parlay'}</button>
      <button type="button" class="more" data-pl="cancel">Cancel</button></div>
  </form>`;
}

function parlayProblem(msg) {
  PL.error = msg;
  const el = document.getElementById('pl-error');
  if (el) { el.textContent = msg; el.hidden = false; }
}
async function saveParlay() {
  if (PL.saving) return;
  const w = parlayWeeks().find(x => x.key === PL.key), d = PL.draft, b = PL.base;
  const me = $('#pl-me').value, pass = $('#pl-pass').value.trim();
  if (!me) return parlayProblem('Pick your team under "Entered by".');
  if (!pass) return parlayProblem('Enter the league passcode.');
  const changes = {legs: {}};
  Object.values(w.lg.teams).forEach(t => {
    const now = d.legs[t.owner], was = b.legs[t.owner], c = {};
    if (now.bet.trim() !== was.bet) c.bet = now.bet.trim();
    if (now.result !== was.result) c.result = now.result;
    if (Object.keys(c).length) changes.legs[t.owner] = {...c, team: t.name};
  });
  if (d.odds !== b.odds) {
    const t = d.odds.replace(/[,\s]/g, '');
    if (t && (!/^[+-]?\d+$/.test(t) || Math.abs(+t) < 100)) return parlayProblem('Odds should look like +25000 or -110.');
    changes.odds = t ? +t : null;
  }
  if (String(d.payout) !== String(b.payout)) {
    const t = String(d.payout).replace(/[$,\s]/g, '');
    if (t && !/^\d*\.?\d+$/.test(t)) return parlayProblem('Payout should be a dollar amount, like 2510.');
    changes.payout = t ? +t : null;
  }
  if (!Object.keys(changes.legs).length && !('odds' in changes) && !('payout' in changes)) return parlayProblem('Nothing has changed yet.');
  store.set('zrc-me', me);
  PL.saving = true; PL.error = '';
  drawParlay();
  try {
    const r = await parlayFetch({passcode: pass, by: ownerTeamName(me), season: w.season, week: w.week,
      placedBy: w.owner, placedByName: mgr(w.teamId, w.lg), changes});
    if (!r.ok) { if (r.badPasscode) store.set('zrc-pass', ''); throw new Error(r.error); }
    store.set('zrc-pass', pass);
    setParlays(r.parlays);
    Object.assign(PL, {state: 'done', editing: false, msg: `Saved ${w.season} Week ${w.week}.`});
  } catch (e) {
    PL.error = e instanceof TypeError ? 'Could not reach the parlay sheet. Your entries are still here; try again.' : e.message;
  }
  PL.saving = false;
  if (S.tab === 'parlay') drawParlay();
}

function viewParlay() {
  const title = `<h2 class="section-title">${esc(T.parlayTitle || 'Parlay Tracker')}</h2>`;
  if (S.historyState !== 'done') return title + `<div class="loading">Checking old tickets…</div>`;
  const weeks = parlayWeeks(), lg = S.lg;
  if (!weeks.length) return title + `<div class="empty">The first parlay is set once a week's scores are final.</div>`;
  const now = weeks[0], p = PL.rows[now.key], st = parlayStatus(p, now.lg.size);
  const by = {};
  const rowFor = o => by[o] = by[o] || {owner: o, placed: 0, hit: 0, miss: 0};
  Object.values(lg.teams).forEach(t => rowFor(t.owner));
  weeks.forEach(w => { rowFor(w.owner).placed++; });

  // near misses: the ones from before this tab existed, then every settled parlay
  const near = {1: [], 2: [], 3: []};
  let hitN = 0, won = 0;
  weeks.forEach(w => {
    const q = PL.rows[w.key];
    if (!q) return;
    const s = parlayStatus(q, w.lg.size);
    Object.entries(q.legs || {}).forEach(([o, l]) => { if (l.result === 'hit') rowFor(o).hit++; if (l.result === 'miss') rowFor(o).miss++; });
    if (s.state === 'hit') { hitN++; won += q.payout ?? payoutFromOdds(q.odds) ?? 0; }
    if (s.done && near[s.misses.length]) near[s.misses.length].push({w, misses: s.misses});
  });
  (pcfg().pastNearMisses || []).forEach(m => { if (near[m.owners.length]) near[m.owners.length].push({misses: m.owners.map(owner => ({owner}))}); });

  const board = Object.values(by).sort((a, b) => (b.placed - a.placed) || ownerTeamName(a.owner).localeCompare(ownerTeamName(b.owner)));
  const years = [...new Set(weeks.map(w => w.season))];
  const canEdit = PL.state === 'done';
  const conn = PL.state === 'off' ? `<div class="empty">Leg entry opens once the league's parlay sheet is connected.</div>`
    : PL.state === 'error' ? `<div class="error">Couldn't load saved parlays. Money totals below are still right; legs will show when the sheet answers.</div>`
    : PL.state === 'idle' ? `<div class="loading">Loading saved parlays…</div>` : '';

  return `${title}${stamp()}
    <div class="parlay-tiles card pad">
      <div><b class="num">${cash(weeks.length * stake())}</b><span>League spent</span></div>
      <div><b class="num">${weeks.length}</b><span>Parlays</span></div>
      <div><b class="num">${hitN}</b><span>Hits logged</span></div>
      <div><b class="num">${cash(won)}</b><span>Won</span></div>
    </div>
    ${PL.msg ? `<div class="saved" role="status">${esc(PL.msg)}</div>` : ''}
    <h3 class="sub-title">${now.season} Week ${now.week} parlay</h3>
    <div class="card pad">
      <div class="parlay-head"><div><div class="small muted">Has to place it</div><div class="punish-who">${esc(mgr(now.teamId, now.lg))}</div>
        <div class="small muted">${esc(ownerNames(now.teamId, now.lg))} · low score in Week ${now.lowWeek} (${f2(now.score)})</div></div>
        <span class="tag leg-${st.state === 'lost' ? 'miss' : st.state}">${esc(st.text)}</span></div>
      ${oddsRow(p, now.lg.size)}
      ${legRows(p, now.lg)}
      ${canEdit && !PL.editing ? `<div class="form-actions"><button class="btn" data-pl="edit" data-key="${now.key}">Enter legs or results</button></div>` : ''}
    </div>
    ${conn}
    ${PL.editing ? `<h3 class="sub-title">Enter a parlay</h3>${parlayForm(weeks)}` : ''}

    <h3 class="sub-title">Spent and leg records</h3>
    <div class="card table-wrap"><table class="wrap-cells parlay-board"><thead><tr><th>Team</th><th class="r">Placed</th><th class="r">Spent</th><th class="r">Legs</th></tr></thead><tbody>
      ${board.map(r => `<tr><td>${teamWho(r.owner)}</td><td class="r">${r.placed}</td><td class="r num">${cash(r.placed * stake())}</td><td class="r num">${r.hit}-${r.miss}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">Spending covers ${years[years.length - 1]} to ${years[0]}, at ${cash(stake())} for each weekly low score, including this week's. Leg records start with the first parlay saved here. Pushes and voids don't count.</p>

    <h3 class="sub-title">So close</h3>
    <div class="grid grid-3">${[1, 2, 3].map(n => `<div class="card pad"><div class="near-n num">${near[n].length}</div>
      <div class="near-l">${n} leg${n > 1 ? 's' : ''} away</div>
      ${near[n].map(x => `<div class="near">${x.w ? `<div class="small muted">${x.w.season} Week ${x.w.week}</div>` : ''}
        ${x.misses.map(m => `<div>${teamWho(m.owner)}${m.bet ? `<div>${esc(m.bet)}</div>` : ''}</div>`).join('')}</div>`).join('')}</div>`).join('')}</div>

    <h3 class="sub-title">Every parlay</h3>
    <div class="grid">${years.map(y => `<details class="card season-log" data-det="y${y}" ${S.open.has('y' + y) ? 'open' : ''}>
      <summary><b>${y}</b> <span class="muted small">${weeks.filter(w => w.season === y).length} parlays · ${cash(weeks.filter(w => w.season === y).length * stake())}</span></summary>
      ${weeks.filter(w => w.season === y).map(w => {
        const q = PL.rows[w.key], s = parlayStatus(q, w.lg.size), k = 'p' + w.key;
        return `<details class="week-log" data-det="${k}" ${S.open.has(k) ? 'open' : ''}><summary><span>Wk ${w.week}</span><b>${esc(mgr(w.teamId, w.lg))}</b>
          ${s.state === 'none' ? '' : `<span class="tag leg-${s.state === 'lost' ? 'miss' : s.state}">${esc(s.text)}</span>`}</summary>
          <div class="pad">${q ? oddsRow(q, w.lg.size) + legRows(q, w.lg) : '<p class="muted small" style="margin:0">No legs on file for this week.</p>'}
          ${q && q.updatedBy ? `<p class="small muted">Last saved by ${esc(q.updatedBy)}, ${esc(new Date(q.updatedAt).toLocaleDateString())}</p>` : ''}
          ${canEdit && !PL.editing ? `<button class="more" data-pl="edit" data-key="${w.key}">Edit this week</button>` : ''}</div></details>`;
      }).join('')}</details>`).join('')}</div>`;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-pl]');
  if (!b) return;
  if (b.dataset.pl === 'cancel') { PL.editing = false; PL.error = ''; drawParlay(); return; }
  openParlayForm(b.dataset.key);
  document.getElementById('parlay-form').scrollIntoView({block: 'start'});
});
document.addEventListener('submit', e => { if (e.target.id === 'parlay-form') { e.preventDefault(); saveParlay(); } });
document.addEventListener('input', e => {
  if (!PL.editing) return;
  const el = e.target;
  if (el.dataset.leg) PL.draft.legs[el.dataset.leg][el.dataset.f] = el.value;
  else if (el.id === 'pl-payout') PL.draft.payout = el.value;
  else if (el.id === 'pl-pass') store.set('zrc-pass', el.value.trim());
  else if (el.id === 'pl-me') store.set('zrc-me', el.value);
  else if (el.id === 'pl-odds') {
    PL.draft.odds = el.value;
    const o = +el.value.replace(/[,\s]/g, '');
    const pay = Math.abs(o) >= 100 ? payoutFromOdds(o) : null;
    PL.draft.payout = pay ?? '';
    $('#pl-payout').value = PL.draft.payout;
  }
});
document.addEventListener('change', e => { if (e.target.id === 'pl-week') openParlayForm(e.target.value); });
document.addEventListener('toggle', e => {
  const k = e.target.dataset && e.target.dataset.det;
  if (k) { if (e.target.open) S.open.add(k); else S.open.delete(k); }
}, true);

/* ---------------- events ---------------- */
function setTab(tab, push = true) {
  S.tab = tab;
  if (push) history.replaceState(null, '', '#' + tab);
  if (['history', 'managers', 'winnings', 'parlay'].includes(tab)) loadHistory();
  if (tab === 'donut') loadDonutHistory();
  if (tab === 'parlay') loadParlays();
  render();
  window.scrollTo({top: Math.min(window.scrollY, $('.tabs-bar').offsetTop), behavior: 'instant'});
}

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) return setTab(tab.dataset.tab);
  const tick = e.target.closest('[data-mu]');
  if (tick) {
    S.weekSel = S.lg.currentMp;
    S.open.add(tick.dataset.mu);
    setTab('week');
    const el = document.getElementById('mu-' + tick.dataset.mu);
    if (el) el.scrollIntoView({behavior: 'smooth', block: 'start'});
    return;
  }
  const tg = e.target.closest('[data-toggle]');
  if (tg) { const k = tg.dataset.toggle; S.open.has(k) ? S.open.delete(k) : S.open.add(k); return render(); }
  const mg = e.target.closest('[data-mgr]');
  if (mg) { const k = mg.dataset.mgr; S.mgrOpen.has(k) ? S.mgrOpen.delete(k) : S.mgrOpen.add(k); return render(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'week-select') { S.weekSel = +e.target.value; render(); }
});
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (h && h !== S.tab) setTab(h, false);
});

async function refresh() {
  if (document.hidden) return;
  try {
    await loadCore();
    await loadNFL();
    await loadBox(S.lg.currentMp, true);
    S.updated = new Date();
    render();
    if (S.tab === 'parlay') loadParlays();
    if (S.tab === 'donut') loadDonutHistory();
  } catch (e) { /* keep showing the last good data */ }
}

async function start() {
  S.season = pickSeason();
  const h = location.hash.slice(1);
  if (h) S.tab = h;
  try {
    await Promise.all([loadCore(), loadPro()]);
    await loadNFL();
    await loadBox(S.lg.currentMp);
    S.updated = new Date();
    render();
    if (['history', 'managers', 'winnings', 'parlay'].includes(S.tab)) loadHistory();
    else setTimeout(loadHistory, 1500);
    if (S.tab === 'donut') loadDonutHistory();
    if (S.tab === 'parlay') loadParlays();
    setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  } catch (e) {
    console.error(e);
    $('#phase-chip').textContent = 'Offline';
    $('#view').innerHTML = `<div class="error">Couldn't reach ESPN (${esc(e.message)}). Check that the league is still public, then refresh.</div>`;
  }
}
start();
})();
