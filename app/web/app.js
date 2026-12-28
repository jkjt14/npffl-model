import { bestLineups, poolOdds } from "/engine.js";
const $ = (s, r = document) => r.querySelector(s), main = $("#main"), esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }), when = (t) => day.format(new Date(t)).replace(",", "").replace(" AM", "am").replace(" PM", "pm").replace(":00", "");
const usd = (n) => "$" + Math.round(n).toLocaleString("en-US"), f1 = (x) => (x == null ? "–" : Number(x).toFixed(1)), pct = (x) => (x > 0 && x < 0.01 ? "<1%" : x < 1 && x > 0.99 ? ">99%" : Math.round(x * 100) + "%");
const ORDER = { QB: 0, RB: 1, WR: 2, TE: 3, DEF: 4 };
let tab = "lineup", S = null, PK = null, LV = null, RP = null, LU = [], ix = 0, open = null, filter = "QB", find = "", mem = {}, picks = null, odds = null, timer;

async function api(path, body) {
  let r; try { r = await fetch("/api/" + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); } catch { throw new Error("No connection. Try again in a moment."); }
  if (r.status === 401) { location.reload(); throw new Error("Sign in again."); } const j = await r.json(); if (!r.ok) throw new Error(j.error || "Something went wrong."); return j;
}
let tt; function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 4500); }
function ask(title, html, yes) { $("#askT").textContent = title; $("#askB").innerHTML = html; $("#askY").textContent = yes; const d = $("#ask"); d.returnValue = "no"; d.showModal(); return new Promise((ok) => d.addEventListener("close", () => ok(d.returnValue === "yes"), { once: true })); }
const save = () => { try { localStorage.setItem("w" + S.week, JSON.stringify(mem)); } catch { } };
const load = () => { mem = { keep: [], drop: [], noThu: false }; try { mem = { ...mem, ...JSON.parse(localStorage.getItem("w" + S.week) || "{}") }; } catch { } };
const by = (id) => S.players.find((p) => p.id === id);

/* ---------- lineup ---------- */
const started = (p) => p.kick <= S.now;
function solveAll() {
  const fixed = S.mine.filter((i) => by(i) && started(by(i))), usable = (p) => fixed.includes(p.id) || (!started(p) && !p.out && !(mem.noThu && when(p.kick).startsWith("Thu") && !mem.keep.includes(p.id)));
  const pool = S.players.filter(usable).map((p) => (fixed.includes(p.id) && !(p.proj > 0) ? { ...p, proj: 0.01 } : p)), ok = new Set(pool.map((p) => p.id)), lock = [...new Set([...fixed, ...mem.keep.filter((i) => ok.has(i))])];
  LU = bestLineups(pool, { k: 12, lock, ban: mem.drop.filter((i) => !lock.includes(i)), within: 2 }); ix = Math.min(ix, Math.max(0, LU.length - 1));
}
const sorted = (ids) => ids.map(by).filter(Boolean).sort((a, b) => ORDER[a.pos] - ORDER[b.pos] || b.proj - a.proj), sameSet = (a, b) => a.length === b.length && a.every((i) => b.includes(i));
function player(p, pips) {
  const isOpen = open === p.id, k = mem.keep.includes(p.id), d = mem.drop.includes(p.id), tag = p.out ? `<span class="tag red">${{ O: "Out", D: "Doubtful", IR: "IR", SUS: "Suspended" }[p.inj]}</span>` : p.noLine ? '<span class="tag red">No line</span>' : p.inj === "Q" ? '<span class="tag">Questionable</span>' : "";
  const mark = pips == null ? "" : `<div class="pips" role="img" aria-label="In ${pips} of ${LU.length} lineups">${LU.map((_, i) => `<i class="${i < pips ? "on" : ""}"></i>`).join("")}</div>`;
  const s = p.stats || {}, st = [["Passing yards", s.py, 0], ["Passing TDs", s.pt, 1], ["Rushing yards", s.ry, 0], ["Catches", s.rc, 1], ["Receiving yards", s.cy, 0], ["Rush or catch TDs", s.td, 1]].filter((x) => x[1] != null).map((x) => `<dt>${x[0]}</dt><dd>${x[1].toFixed(x[2])}</dd>`).join("");
  return `<div class="pl"><button type="button" data-open="${p.id}" aria-expanded="${isOpen}"><span class="pos ${p.pos}">${p.pos}</span><span><span class="nm">${esc(p.name)}${k ? '<span class="tag">Keeping</span>' : ""}${d ? '<span class="tag red">Dropped</span>' : ""}${tag}</span><span>${p.home ? "vs" : "at"} ${p.opp}, ${started(p) ? "started" : when(p.kick)}</span>${mark}</span><span class="pj"><b>${f1(p.proj)}</b><span>${usd(p.sal)}</span></span></button>${isOpen ? `<div class="more"><dl>${p.pos === "DEF" ? `<dt>${p.opp} expected to score</dt><dd>${f1(p.oimp)}</dd>` : `<dt>Betting lines say</dt><dd>${p.props == null ? (p.lined ? "no line" : "not bought yet") : f1(p.props)}</dd><dt>Expert ranking says</dt><dd>${f1(p.second)}${p.rank ? ` (${p.pos}${Math.round(p.rank)})` : ""}</dd><dt>${p.team} expected to score</dt><dd>${f1(p.imp)}</dd>`}${p.mfl != null ? `<dt>MFL projects</dt><dd>${f1(p.mfl)}</dd>` : ""}${st}${p.note ? `<dt>Injury</dt><dd>${esc(p.note)}</dd>` : ""}</dl>${started(p) ? "" : `<div class="row"><button type="button" class="quiet ${k ? "on" : ""}" data-keep="${p.id}">${k ? "Stop keeping" : "Keep"}</button><button type="button" class="quiet ${d ? "on" : ""}" data-drop="${p.id}">${d ? "Allow again" : "Drop"}</button></div>`}</div>` : ""}</div>`;
}
function vLineup() {
  if (S.missing.length) return `<section><h2>${S.missing.length > 1 ? "Two keys" : "One key"} to add</h2><p style="margin-top:8px">The app is running, but it can't read the league yet. In Cloudflare, open npffl-model, then Settings, then Variables and Secrets, and add:</p><p style="margin-top:10px">${S.missing.map((m) => `<b>${m}</b>`).join("<br>")}</p><p style="margin-top:10px">Then tap Refresh.</p></section>`;
  if (!S.players.length) return `<section><h2>No week ${S.week} players yet</h2><p style="margin-top:8px">Tap Refresh. If it stays empty, MFL hasn't posted this week's salaries.</p></section>${feeds(S)}`;
  const gone = S.mine.filter((i) => !by(i)).length;
  if (gone) return `<section><h2>Your week ${S.week} lineup is locked</h2><p style="margin-top:8px">${gone === 9 ? "All nine of your starters have" : `${gone} of your starters ${gone > 1 ? "have" : "has"}`} already played, and the app has no saved salary for ${gone > 1 ? "them" : "him"}, so it won't suggest or send changes this week. See Live for your score.</p>${gone < 9 ? `<p style="margin-top:10px"><a href="${esc(S.mflPage)}" target="_blank" rel="noopener" style="color:var(--link);font-weight:600">Make a change on MFL's lineup page</a></p>` : ""}</section>` + pool();
  solveAll(); const L = LU[ix]; let h = "";
  if (S.swaps.length) h += S.swaps.map((s) => `<div class="note alarm"><b>${esc(s.name)} ${esc(s.why)}.</b> ${s.in ? `Best swap: ${esc(s.inName)}, ${f1(s.inProj)}.` : "No single swap fits. Pick a new lineup below."}</div>`).join("") + (S.swaps.every((s) => s.in) ? `<div style="padding:10px 16px 0"><button type="button" class="go wide" data-swap>Send ${S.swaps.length > 1 ? "these swaps" : "this swap"} to MFL</button></div>` : "");
  if (S.lastSent && !S.lastSent.ok) h += `<div class="note alarm"><b>MFL refused your last lineup.</b> ${esc(S.lastSent.reply)}<br><a href="${esc(S.mflPage)}" target="_blank" rel="noopener">Make the change on MFL's lineup page</a></div>`;
  if (S.players.some((p) => p.basis === "mfl")) h += `<div class="note">Early look. This week's expert rankings aren't out yet, so these are MFL's own projections for now.</div>`;
  else if (S.propsCost && !S.propsReady) h += `<div class="note">Betting lines for players aren't in yet. They're bought about an hour before kickoff, when they're most accurate.</div>`;
  if (!L) return h + `<section><h2>No legal lineup</h2><p style="margin-top:8px">${mem.keep.length || mem.drop.length ? "Your kept and dropped players leave no team that fits under $60,000." : "There aren't enough projected players yet. Tap Refresh, or check the feeds under Report."}</p><button type="button" class="quiet" data-clear style="margin-top:12px">Clear my changes</button></section>` + pool();
  const P = sorted(L.ids), sal = P.reduce((a, p) => a + p.sal, 0), cnt = (id) => LU.filter((l) => l.ids.includes(id)).length, onMfl = sameSet(L.ids, S.mine), gap = LU[0].v - LU.at(-1).v, ins = P.filter((p) => !LU[0].ids.includes(p.id)), outs = sorted(LU[0].ids).filter((p) => !L.ids.includes(p.id));
  h += `<section><div class="total"><b>${f1(L.v)}</b><span>projected<br><span class="dim">${usd(sal)} spent, ${usd(60000 - sal)} left</span></span></div>
  <div class="step"><button type="button" data-ix="-1" aria-label="Previous lineup" ${ix ? "" : "disabled"}>‹</button><div><b>Lineup ${ix + 1} of ${LU.length}</b><br><span class="small dim">${ix ? `${esc(ins.map((p) => last(p)).join(", "))} for ${esc(outs.map((p) => last(p)).join(", "))}` : "Highest projection"}</span></div><button type="button" data-ix="1" aria-label="Next lineup" ${ix < LU.length - 1 ? "" : "disabled"}>›</button></div>
  ${LU.length > 1 ? `<p class="small dim" style="margin-top:8px">All ${LU.length} are within ${gap.toFixed(1)} points, so it's a coin flip between them. The bars under each name show how many he's in.</p>` : ""}
  <div class="sheet">${P.map((p) => player(p, cnt(p.id))).join("")}</div>
  <button type="button" class="go wide" data-send style="margin-top:16px" ${onMfl ? "disabled" : ""}>${onMfl ? "MFL has this lineup" : "Send this lineup to MFL"}</button>
  <p class="small dim" style="margin-top:8px">${S.mine.length === 9 ? (onMfl ? "" : "MFL has a different lineup in now.") : S.mine.length ? `MFL shows ${S.mine.length} starters now.` : "MFL has no lineup from you this week."}</p>
  <label class="sw"><input type="checkbox" data-thu ${mem.noThu ? "checked" : ""}> Leave out Thursday players</label>${mem.keep.length || mem.drop.length ? '<button type="button" class="quiet" data-clear>Clear my changes</button>' : ""}</section>`;
  return h + pool();
}
const last = (p) => (p.pos === "DEF" ? p.team + " defense" : p.name.split(" ").slice(1).join(" ") || p.name);
function pool() { const q = find.toLowerCase(), L = S.players.filter((p) => (q ? p.name.toLowerCase().includes(q) || p.team.toLowerCase() === q : p.pos === filter) && (p.proj != null || q)).slice(0, 40); return `<section><h2>All players</h2><input type="search" data-find placeholder="Find a player or team" value="${esc(find)}" aria-label="Find a player or team"><div class="bar">${Object.keys(ORDER).map((k) => `<button type="button" data-pos="${k}" class="${!q && k === filter ? "on" : ""}">${k}</button>`).join("")}</div><div class="sheet" id="pool">${L.map((p) => player(p)).join("") || '<p class="empty">No match this week.</p>'}</div></section>`; }

/* ---------- pick'em ---------- */
function vPicks() {
  if (!PK) return '<p class="empty">Loading the pool.</p>'; if (!PK.games.length || !PK.entrants.length) return `<section><h2>Pool not loaded</h2><p style="margin-top:8px">${esc(PK.feed?.note || "Tap Refresh to try again.")}</p></section>`;
  picks ||= structuredClone(Object.keys(PK.mine).length >= PK.games.length ? PK.mine : PK.suggested);
  odds ||= poolOdds(PK.games, PK.entrants, PK.me, picks, PK.weeksLeft); const me = odds.find((o) => o.id === PK.me), n = PK.games.length, G = [...PK.games].sort((a, b) => (picks[b.id]?.[1] || 0) - (picks[a.id]?.[1] || 0)), changed = PK.games.some((g) => g.kick > PK.now && (PK.mine[g.id]?.[0] !== picks[g.id]?.[0] || PK.mine[g.id]?.[1] !== picks[g.id]?.[1])), openG = G.filter((g) => g.kick > PK.now), left = PK.weeksLeft;
  const row = (g) => { const p = picks[g.id] || ["", ""], lock = g.kick <= PK.now, i = openG.indexOf(g), t = (c, pr) => `<button type="button" class="tm ${p[0] === c ? (g.win ? (g.win === c ? "won" : "lost") : "on") : ""}" data-pick="${g.id}|${c}" ${lock ? "disabled" : ""} aria-pressed="${p[0] === c}">${c}<small>${g.win ? (g.win === c ? "won" : "lost") : pct(pr)}</small></button>`;
    return `<div class="gm"><span class="rk">${p[1]}</span>${t(g.away, 1 - g.ph)}${t(g.home, g.ph)}<span class="mv">${lock ? "" : `<button type="button" data-up="${g.id}" aria-label="More confident" ${i ? "" : "disabled"}>▲</button><button type="button" data-down="${g.id}" aria-label="Less confident" ${i < openG.length - 1 ? "" : "disabled"}>▼</button>`}</span><span class="when">${lock ? (g.score ? `${g.away} ${g.score[0]}, ${g.home} ${g.score[1]}${g.win ? ", final" : ""}` : "Started") : when(g.kick)}</span></div>`; };
  const E = PK.entrants.map((e) => ({ ...e, ...odds.find((o) => o.id === e.id) })).sort((a, b) => b.win - a.win || b.exp - a.exp), pts = (e) => e.before + PK.games.reduce((a, g) => a + (g.win && (e.picks[g.id] || (e.id === PK.me && PK.mine[g.id]) || [])[0] === g.win ? (e.picks[g.id] || PK.mine[g.id])[1] : 0), 0);
  return `<section><div class="total"><b>${pct(me?.win || 0)}</b><span>to win the pool<br><span class="dim">with these picks${left ? `, ${left} week${left > 1 ? "s" : ""} to go after this` : ""}</span></span></div>
  <div class="sheet">${G.map(row).join("")}</div><button type="button" class="go wide" data-sendpicks style="margin-top:16px" ${changed ? "" : "disabled"}>${changed ? "Send picks to MFL" : "MFL has these picks"}</button><button type="button" class="quiet wide" data-suggest style="margin-top:10px">Use the best-odds picks</button></section>
  <section><h2>Pool standings</h2><table><thead><tr><th>Team</th><th>Points</th><th>Win pool</th></tr></thead><tbody>${E.map((e) => `<tr class="${e.id === PK.me ? "me" : ""}"><td>${esc(e.name)}</td><td>${pts(e)}</td><td>${pct(e.win)}</td></tr>`).join("")}</tbody></table><p class="small dim" style="margin:10px 0">Other people's picks count only after each game kicks off. Until then the odds assume they mostly take favorites.</p></section>`;
}
/* ---------- live ---------- */
function vLive() {
  if (!LV) return '<p class="empty">Loading live scores.</p>'; if (!LV.teams.length) return `<section><h2>No live scores yet</h2><p style="margin-top:8px">${esc(LV.feed && !LV.feed.ok ? LV.feed.note : "They fill in once the week's first game kicks off.")}</p></section>`;
  const likely = (t) => (t.guess || []).filter((g) => g.p >= 0.15), names = (t) => likely(t).slice(0, t.hid + 1).map((g) => `${esc(g.name)} ${pct(g.p)}`).join(", ");
  const me = LV.teams.find((t) => t.id === LV.me), op = LV.teams.find((t) => t.id === LV.opponent), team = (t) => `<div class="tms ${t.id === LV.me ? "me" : ""}"><button type="button" data-team="${t.id}" aria-expanded="${open === t.id}"><span><span class="nm">${esc(t.name)}</span><span>${t.toPlay ? `${t.toPlay} still to play${t.id !== LV.me && names(t) ? `: ${names(t)}` : ""}` : t.players.length ? "All players started" : "No lineup"}</span></span><b>${f1(t.score)}</b><span class="dim">${f1(t.exp)} exp.</span></button>${open === t.id ? `<ul>${t.players.map((p) => `<li><span>${esc(p.name)} <span class="dim">${p.pos}${p.started ? (p.left > 0 ? `, ${Math.ceil(p.left * 60)} min left` : ", final") : ", to play"}</span></span><b>${f1(p.pts)}</b></li>`).join("") || '<li class="dim">Players show once their games start.</li>'}</ul>` : ""}</div>`;
  return (me && op ? `<section><div class="total"><b>${pct(LV.chance)}</b><span>to beat ${esc(op.name)}<br><span class="dim">${f1(me.score)} to ${f1(op.score)} now, ${f1(me.exp)} to ${f1(op.exp)} expected</span></span></div>${likely(op).length ? `<p style="margin-top:10px">Probably still to play: ${likely(op).slice(0, 4).map((g) => `<b>${esc(g.name)}</b> (${pct(g.p)}, projected ${f1(g.proj)})`).join(", ")}</p>` : ""}<div class="chance"><i style="width:${(LV.chance * 100).toFixed(1)}%"></i></div></section>` : "") + `<section><h2>Everyone this week</h2><div style="margin-top:8px">${LV.teams.map(team).join("")}</div>${LV.teams.some((t) => t.guess?.length) ? '<p class="small dim" style="margin:12px 0">Names with a percentage are guesses from salary left, open positions and games still to come. Real players show at kickoff.</p>' : ""}</section>`;
}
/* ---------- report ---------- */
const ago = (t, now) => { const m = Math.max(0, Math.round((now - t) / 60000)); return m < 2 ? "just now" : m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
function feeds(o) { const F = Object.entries(o.feeds || {}); return F.length ? `<section><h2>Data feeds</h2><table><tbody>${F.map(([k, f]) => `<tr><td>${esc(k)}<br><span class="small ${f.ok ? "dim" : "bad"}">${esc(f.note)}</span></td><td class="small ${f.ok ? "good" : "bad"}">${f.ok ? ago(f.at, o.now) : /still last week|no prop lines|isn't set|salaries on MFL yet|aren't final/.test(f.note) ? "Waiting" : "Failed"}</td></tr>`).join("")}</tbody></table></section>` : ""; }
function vReport() {
  if (!RP) return '<p class="empty">Loading the report.</p>'; const W = RP.weeks.slice().reverse(), src = ["Model", "FantasyPros", "MFL projections"];
  const g = W.map((w) => `<section><h2>Week ${w.week}</h2><table><thead><tr><th>Source</th><th>Avg miss</th><th>Lineup scored</th></tr></thead><tbody>${src.map((s) => { const x = w.src[s] || {}; return `<tr class="${s === "Model" ? "me" : ""}"><td>${s}</td><td>${x.miss ? x.miss.toFixed(2) : "–"}</td><td>${f1(x.lineup)}</td></tr>`; }).join("")}</tbody></table><p class="small dim" style="margin-top:8px">Your MFL lineup scored ${f1(w.you)}. League average ${f1(w.league)}, high ${f1(w.high)}. "Lineup scored" averages each source's 25 best lineups, which takes out most of the luck.</p><h3 style="font-size:17px;margin-top:14px">Biggest misses</h3><table><tbody>${w.misses.map((m) => `<tr><td>${esc(m.name)}</td><td>${f1(m.proj)} projected</td><td>${f1(m.act)}</td></tr>`).join("")}</tbody></table></section>`).join("");
  const can = "serviceWorker" in navigator && "PushManager" in window, home = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  return (g || `<section><h2>Nothing to grade yet</h2><p style="margin-top:8px">Every projection is saved right before kickoff. Week ${RP.week} gets graded the morning after its last game, against FantasyPros and MFL.</p></section>`) + `<section><h2>Alerts</h2><p style="margin:8px 0 12px">${S?.alerts ? `On for ${S.alerts} device${S.alerts > 1 ? "s" : ""}. ` : ""}Get a notification when one of your starters looks out, with the best swap.</p>${can && home ? '<button type="button" class="quiet" data-alerts>Turn on alerts here</button>' : `<p class="small dim">On iPhone: tap Share, then Add to Home Screen, and open the app from there to turn these on.</p>`}</section>${RP.credits != null ? `<section><h2>Betting line credits</h2><p style="margin-top:8px">${RP.credits} left this month. Each game costs 6.</p></section>` : ""}` + feeds(RP);
}

/* ---------- frame ---------- */
function draw() {
  $("#title").textContent = S ? `Week ${S.week}` : "FlatFootWorks"; $("#sub").textContent = S?.projAt ? `Updated ${ago(S.projAt, S.now)}. ${S.propsReady ? `Player lines in for ${S.propsReady} of ${S.games.length} games.` : "No player lines yet."}` : "";
  document.querySelectorAll("nav button").forEach((b) => (b.dataset.tab === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  main.innerHTML = !S ? '<p class="empty">Loading the latest numbers.</p>' : { lineup: vLineup, picks: vPicks, live: vLive, report: vReport }[tab]();
}
async function show(t) {
  tab = t; open = null; scrollTo(0, 0); draw(); clearInterval(timer);
  try { if (t === "picks") { PK = await api("pickem"); picks = odds = null; } if (t === "report") RP = await api("report"); if (t === "live") { LV = await api("live"); timer = setInterval(async () => { if (document.hidden) return; try { LV = await api("live"); if (tab === "live") draw(); } catch { } }, 60000); } if (tab === t) draw(); } catch (e) { toast(e.message); }
}
async function work(b, label, fn) { const t = b.textContent; b.disabled = true; b.textContent = label; try { await fn(); } catch (e) { toast(e.message); } finally { b.disabled = false; b.textContent = t; draw(); } }
async function sendLineup(ids, b) {
  const L = sorted(ids); if (!(await ask("Send to MFL?", `<ul>${L.map((p) => `<li><b>${p.pos}</b> ${esc(p.name)}</li>`).join("")}</ul>`, "Send lineup"))) return;
  await work(b, "Sending", async () => { const r = await api("lineup", { ids }); S = r.state; toast(r.ok ? (r.confirmed ? "Sent. MFL shows this lineup." : "MFL accepted it, but doesn't show it yet. Refresh to check.") : "MFL said no: " + r.reply); });
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button"); if (!b) return; const d = b.dataset;
  if (d.tab) return show(d.tab);
  if (b.id === "refresh") return work(b, "Refreshing", async () => { const n = S?.propsCost || 0; let props = false; if (n && !S.missing.length) props = await ask("Buy player lines now?", `<p style="margin-top:8px">${n} credits for ${n / 6} game${n > 6 ? "s" : ""}${S.credits != null ? `, out of ${S.credits} left` : ""}. Each game is bought once, so later is better. They're bought automatically about an hour before kickoff.</p>`, "Buy now"); S = await api("refresh", { props }); PK = LV = RP = null; if (tab !== "lineup") await show(tab); toast("Updated."); });
  if (d.open || d.team) { open = open === (d.open || d.team) ? null : d.open || d.team; return draw(); }
  const flip = (a, o, id) => { mem[o] = mem[o].filter((x) => x !== id); mem[a] = mem[a].includes(id) ? mem[a].filter((x) => x !== id) : [...mem[a], id]; ix = 0; save(); draw(); };
  if (d.keep) return flip("keep", "drop", d.keep); if (d.drop) return flip("drop", "keep", d.drop);
  if ("clear" in d) { mem.keep = []; mem.drop = []; ix = 0; save(); return draw(); }
  if (d.ix) { ix += Number(d.ix); return draw(); } if (d.pos) { filter = d.pos; find = ""; return draw(); }
  if ("send" in d) return sendLineup(LU[ix].ids, b);
  if ("swap" in d) return sendLineup([...S.mine.filter((i) => !S.swaps.some((s) => s.out === i)), ...S.swaps.map((s) => s.in)], b);
  if (d.pick) { const [g, t] = d.pick.split("|"); picks[g] = [t, picks[g]?.[1]]; odds = null; return draw(); }
  if (d.up || d.down) { const G = PK.games.filter((g) => g.kick > PK.now).sort((a, c) => picks[c.id][1] - picks[a.id][1]), i = G.findIndex((g) => g.id === (d.up || d.down)), o = G[i + (d.up ? -1 : 1)]; if (o) { const a = picks[G[i].id], c = picks[o.id]; [a[1], c[1]] = [c[1], a[1]]; odds = null; draw(); } return; }
  if ("suggest" in d) { picks = structuredClone(PK.suggested); odds = null; return draw(); }
  if ("sendpicks" in d) { if (!(await ask("Send picks to MFL?", `<p style="margin-top:8px">${PK.games.filter((g) => g.kick > PK.now).length} open games with these confidence points.</p>`, "Send picks"))) return; return work(b, "Sending", async () => { const r = await api("pickem", { picks }); if (r.ok) { PK = await api("pickem"); picks = odds = null; } toast(r.ok ? (r.confirmed ? "Sent. MFL shows these picks." : "MFL accepted them, but doesn't show them yet. Refresh to check.") : "MFL said no: " + r.reply); }); }
  if ("alerts" in d) return work(b, "Turning on", async () => { if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them in your phone's settings."); const reg = await navigator.serviceWorker.ready, { key } = await api("push"), raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)); const s = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw })); await api("push", s.toJSON()); S = await api("state"); toast("Alerts are on."); });
});
document.addEventListener("change", (e) => { if ("thu" in e.target.dataset) { mem.noThu = e.target.checked; ix = 0; save(); draw(); } });
let ft; document.addEventListener("input", (e) => { if (!("find" in e.target.dataset)) return; find = e.target.value; clearTimeout(ft); ft = setTimeout(() => { draw(); const f = $("[data-find]"); f.focus(); f.setSelectionRange(find.length, find.length); }, 250); });
document.addEventListener("visibilitychange", async () => { if (document.hidden || !S || Date.now() - seen < 5 * 60000) return; try { S = await api("state"); seen = Date.now(); if (tab === "lineup") draw(); else show(tab); } catch { } });
let seen = Date.now();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => { });
try { S = await api("state"); load(); draw(); if (!S.missing.length && !S.players.length) { S = await api("refresh", { props: false }); load(); draw(); } } catch (e) { main.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
