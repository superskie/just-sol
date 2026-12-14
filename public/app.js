// Just SOL? front end. Renders /api/analyze results (or a precomputed example) without any framework.
const $ = (s) => document.querySelector(s);
const pct = (x, d = 0) => (x == null || !isFinite(x) ? 'n/a' : (x * 100).toFixed(d) + '%');
const usd = (x) => {
  if (x == null || !isFinite(x)) return 'n/a';
  const a = Math.abs(x), s = x < 0 ? '-' : '';
  if (a >= 1e6) return s + '$' + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M';
  if (a >= 1e4) return s + '$' + Math.round(a / 1e3) + 'k';
  return s + '$' + Math.round(a).toLocaleString('en-US');
};
const short = (a) => a.slice(0, 4) + '...' + a.slice(-4);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

let EXAMPLES = [], PROOF = null;
// Loading flavor lines (UI only; they rotate on a timer and do not report real progress).
const QUIPS = ['Solly is sniffing the bag...', 'Asking CoinGecko for prices...', 'Finding the deepest pool of each coin...', 'Pulling 90 days of 4-hour candles...', 'Peeking under the costume...'];

async function boot() {
  [EXAMPLES, PROOF] = await Promise.all([
    fetch('/data/examples.json').then((r) => r.json()).catch(() => []),
    fetch('/data/proof.json').then((r) => r.json()).catch(() => null),
  ]);
  $('#examples').innerHTML = EXAMPLES.map((e) => `<button class="chip" data-w="${e.wallet}">${esc(e.title)}<i>${pct(e.justSol)}</i></button>`).join('');
  $('#examples').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-w]');
    if (b) go(b.dataset.w);
  });
  document.querySelector('.preview')?.addEventListener('click', (ev) => go(ev.currentTarget.dataset.w));
  $('#form').addEventListener('submit', (ev) => { ev.preventDefault(); go($('#wallet').value.trim()); });
  const w = new URLSearchParams(location.search).get('w');
  if (w) go(w, { push: false });
}

// Only the latest request may render: a slow live result must not overwrite a later click.
let RUN = 0;

async function go(wallet, { push = true, live = false } = {}) {
  if (!wallet) return;
  const run = ++RUN;
  $('#wallet').value = wallet;
  if (push) history.pushState(null, '', '?w=' + wallet);
  const ex = EXAMPLES.find((e) => e.wallet === wallet);
  const status = $('#status');
  $('#result').hidden = true;
  if (ex && !live) {
    const r = await fetch(`/data/examples/${wallet}.json`).then((x) => x.json()).catch(() => null);
    if (run !== RUN) return;
    if (r) { render(r, ex); return; }
  }
  status.hidden = false;
  status.className = 'status';
  status.innerHTML = `<div class="sniffscene" aria-hidden="true"><div class="trail">${'<i></i>'.repeat(8)}</div><div class="walker"><img class="sniff" src="/solly.webp" alt="" width="72" height="72"></div></div><div class="statuscopy"><b class="quip">${QUIPS[0]}</b><div>Reading the wallet, then about 20 CoinGecko calls: token prices, the deepest pool of each coin and 90 days of 4-hour candles. Usually 5 to 15 seconds.</div><div class="loadbar"><i></i></div></div>`;
  window.Motion?.scan(status);
  window.Motion?.quips(status.querySelector('.quip'), QUIPS);
  try {
    let res = await fetch('/api/analyze?wallet=' + encodeURIComponent(wallet));
    if (res.status >= 500) { await new Promise((ok) => setTimeout(ok, 2500)); res = await fetch('/api/analyze?wallet=' + encodeURIComponent(wallet)); }
    const r = await res.json().catch(() => null); // an HTML error page from the host is not JSON
    if (run !== RUN) return;
    if (!r) throw new Error(`The server is busy right now (error ${res.status}). Try again in a minute.`);
    if (!res.ok || r.error) throw new Error(r.error || 'Request failed');
    render(r, ex);
  } catch (e) {
    if (run !== RUN) return;
    status.className = 'status error';
    status.innerHTML = `<img class="sniff" src="/solly-sad.webp" alt="" width="58" height="72"><div>${esc(e.message)}</div>`;
  }
}

// Below this share of graded value the page shows no grade: a grade would describe the leftovers (e.g. dust SOL).
const MIN_COVERAGE = 0.3;

function bandStats(key) { return PROOF?.bands?.find((b) => b.key === key); }

function render(r, ex) {
  window.JustSolResult = r;
  $('#status').hidden = true;
  const el = $('#result');
  el.hidden = false;
  if (r.empty) {
    el.innerHTML = `<div class="card emptycard"><img class="hmascot sm" src="/solly-sad.webp" alt="" width="120" height="150"><div class="label">Empty bowl</div><h2>Nothing to measure here</h2><p>This wallet holds no SOL and no coin we could grade (needs a CoinGecko price, a pool with at least $20k liquidity and 60 days of candles). Stablecoins: ${usd(r.stableUsd)}.</p>${ungradedHtml(r)}</div>`;
    return;
  }
  if (r.coverage < MIN_COVERAGE) {
    el.innerHTML = `<div class="card emptycard"><img class="hmascot sm" src="/solly-sad.webp" alt="" width="120" height="150"><div class="label">Too little to grade</div><h2>Most of this wallet cannot be measured</h2><p>Only ${pct(r.coverage)} of its value (${usd(r.total)} of ${usd(r.total + r.ungradedUsd)}) passed the checks (a CoinGecko price, a pool with at least $20k liquidity, 60 days of candles), so a grade would describe the leftovers, not the wallet.</p>${ungradedHtml(r)}</div>`;
    return;
  }
  const g = r.grade, bs = bandStats(g.band.key);
  const hidden = r.exposure.hiddenSol, direct = r.solDirectUsd >= 1 ? r.solDirectUsd : 0;
  const coins = r.holdings.filter((h) => !h.isSol);
  const weak = coins.filter((h) => h.r2 < 0.1);
  const betsLine = `${r.positions} position${r.positions === 1 ? '' : 's'}, ${r.effectiveBets.toFixed(1)} real bet${r.effectiveBets < 1.5 ? '' : 's'}`;
  const shareText = `${betsLine}: ${pct(r.justSol)} of this Solana wallet's swings are just SOL. Checked with Just SOL?`;
  const exNote = ex ? `<p class="exnote">${esc(ex.note)} Snapshot from ${day(r.asOf)}. <button class="link" id="live">Re-run it live</button></p>` : `<p class="exnote">Live result, ${new Date(r.asOf).toUTCString().slice(5, 22)} UTC.</p>`;

  el.innerHTML = `
  <div class="ticket grade-${g.band.key}">
    <div class="ticket-top">
      <div class="wallethead"><span class="mono">${esc(short(r.wallet))}</span> <a href="https://solscan.io/account/${encodeURIComponent(r.wallet)}" target="_blank" rel="noopener">Solscan</a></div>
    </div>
    <div class="headline">
      <div class="bignum">
        <div class="big">${pct(r.justSol)}</div>
        <h2>of this wallet's swings are just SOL.</h2>
      </div>
      <div class="hm">${g.band.key === 'none' ? '<div class="raincloud" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>' : ''}<img class="hmascot" src="/${({ mostly: 'solly-shock', none: 'solly-sad' })[g.band.key] || 'solly'}.webp" alt="" width="240" height="234"></div>
    </div>
    <p class="verdict">${verdict(r)}</p>
    <div class="facts">
      <div><b>${r.positions}</b><span>position${r.positions === 1 ? '' : 's'} held</span></div>
      <div><b>${r.effectiveBets.toFixed(1)}</b><span>independent bet${r.effectiveBets < 1.5 ? '' : 's'}, really</span></div>
      <div><b>${usd(r.total)}</b><span>graded</span></div>
    </div>
    <div class="ticket-notes">
      <p>Measured on ${r.window.days} days of 4-hour candles (${day(r.window.from)} to ${day(r.window.to)}).${coverageText(r) ? ` The graded value covers${coverageText(r).slice(1)}.` : ''}</p>
      <p class="muted">${pct(r.justSol)} is the share of the variance SOL explains. Over the whole ${r.window.days} days, a SOL hedge sized with hindsight would have shrunk the swings by about ${pct(r.maxRemovable)}; single weeks land above or below that, as the grade below shows.</p>
      ${exNote}
    </div>
  </div>

  <div class="grid2">
    <div class="card grade grade-${g.band.key} rv">
      <div class="label">Hedge grade</div>
      <div class="band">${esc(g.band.label)}</div>
      <p>In ${r.folds.length} test weeks the hedge never saw (sized on the 30 days before each), a SOL short removed <b>${pct(g.min)} to ${pct(g.max)}</b> of this wallet's swings. In the weaker quarter of weeks: <b>${pct(g.score)}</b>.</p>
      ${bs && g.band.key !== 'none' ? `<p class="muted">On the Proof page, ${bs.wallets} random wallets graded "${esc(bs.label)}" saw a median <b>${pct(bs.medianRealized)}</b> removed over the next 30 days (1 in 4 got under ${pct(bs.p25Realized)}).</p>` : ''}
      ${g.betaCv > 0.4 && g.band.key !== 'none' ? `<p class="warn">The SOL link of this wallet changed a lot from week to week (beta varied ${pct(g.betaCv)}), so treat the size below as rough.</p>` : ''}
      ${foldChart(r.folds)}
    </div>
    <div class="card where rv">
      <div class="label">Where the SOL sits</div>
      <div class="stack">${stackBar(r.justSol, direct, Math.max(0, hidden))}</div>
      ${g.band.key === 'none' ? `<p>${direct >= 1 ? `You hold <b>${usd(direct)}</b> of SOL directly. ` : ''}Your coins' link to SOL is too weak and noisy to size a hedge from.</p>` : `<p>Your SOL exposure is <b>${usd(direct + Math.max(0, hidden))}</b>: <b>${usd(direct)}</b> of SOL you hold directly${direct ? '' : ' (none)'}, ${hidden >= 0 ? `plus <b>${usd(hidden)}</b> hidden inside your coins (each coin's value times its 30-day beta to SOL)` : `while your coins lean slightly against SOL over the last 30 days, so they add none`}.</p>`}
      <p class="muted">The bar splits the wallet's swings: ${pct(r.justSol)} follow SOL, ${pct(1 - r.justSol)} come from the coins themselves (their own news, rugs, rotations), which no SOL hedge touches.</p>
    </div>
  </div>

  <div class="card move rv">
    <div class="label">The move</div>
    ${moveTitle(r)}
    ${g.band.key === 'none' ? '' : moveHtml(r)}
    <p class="muted">What it cannot do: protect you from a single coin dumping on its own news, a rug or a coin going to zero. That part is ${pct(1 - r.justSol)} of your swings, and the only fix for it is holding less of that coin.</p>
  </div>

  ${r.worst ? `<div class="grid2">
    <div class="card week worst rv">
      <div class="label">Worst week in the window</div>
      <h3>${day(r.worst.from)} to ${day(r.worst.to)}</h3>
      <div class="replay"><div><span>Unhedged</span><b class="neg">${usd(r.worst.raw * r.total)}</b><small>${pct(r.worst.raw, 1)}</small></div><div><span>With the SOL hedge</span><b class="${r.worst.hedged < 0 ? 'neg' : 'pos'}">${usd(r.worst.hedged * r.total)}</b><small>${pct(r.worst.hedged, 1)}</small></div></div>
      <p class="muted">SOL moved ${pct(r.worst.solMove, 1)} that week. Hedge sized with the beta from the 30 days before (${r.worst.beta.toFixed(2)}), on today's holdings.</p>
    </div>
    <div class="card week best rv">
      <div class="label">Best week, the upside you give up</div>
      <h3>${day(r.best.from)} to ${day(r.best.to)}</h3>
      <div class="replay"><div><span>Unhedged</span><b class="pos">${usd(r.best.raw * r.total)}</b><small>${pct(r.best.raw, 1)}</small></div><div><span>With the SOL hedge</span><b class="${r.best.hedged < 0 ? 'neg' : 'pos'}">${usd(r.best.hedged * r.total)}</b><small>${pct(r.best.hedged, 1)}</small></div></div>
      <p class="muted">A hedge cuts both ways: SOL moved ${pct(r.best.solMove, 1)} that week.</p>
    </div>
  </div>` : ''}

  <div class="card coincard rv">
    <div class="label">Coin by coin</div>
    <div class="tablewrap"><table class="coins"><thead><tr><th>Coin</th><th>Value</th><th title="How much of the coin's 4h moves SOL explains (R squared)">Moves with SOL</th><th title="Move of the coin per 1% SOL move">Beta</th><th title="Share of the wallet's total swings that comes from this coin">Share of risk</th></tr></thead>
    <tbody>${r.holdings.map((h, i) => `<tr style="--r:${i}"><td>${h.image ? `<img src="${esc(h.image)}" alt="" width="20" height="20" loading="lazy">` : '<span class="dot"></span>'}<span>${esc(h.symbol)}</span>${h.r2 < 0.1 && !h.isSol ? '<em class="tag">SOL hedge does not help</em>' : ''}</td><td>${usd(h.value)}</td><td>${meter(h.r2)}</td><td>${h.beta.toFixed(2)}</td><td>${pct(h.riskShare)}</td></tr>`).join('')}</tbody></table></div>
    ${weak.length ? `<p class="muted">${weak.map((h) => esc(h.symbol)).join(', ')} barely move${weak.length === 1 ? 's' : ''} with SOL: a SOL short does nothing for ${weak.length === 1 ? 'it' : 'them'}. Only a smaller position lowers that risk.</p>` : ''}
    ${ungradedHtml(r)}
  </div>

  <div class="card share rv">
    <img src="/solly.webp" alt="" width="84" height="84">
    <div class="sharecopy"><b>${betsLine}.</b><span>${pct(r.justSol)} just SOL. Show the timeline what is under the costume.</span></div>
    <a class="btn" target="_blank" rel="noopener" href="https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(location.origin + '/?w=' + r.wallet)}">Share on X</a>
    <button class="btn ghost" id="copy">Copy link</button>
    <div class="sharecardrow">
      <canvas id="sharecard" width="1200" height="675" role="img" aria-label="Share card: ${esc(betsLine)}, ${pct(r.justSol)} just SOL, graded ${esc(g.band.label)}"></canvas>
      <div class="sharecardbtns"><button class="btn ghost" id="saveimg">Save image</button><button class="btn ghost" id="copyimg" hidden>Copy image</button><span class="small">Attach it to your post: X does not pull images from a link you paste.</span></div>
    </div>
  </div>

  <details class="card sources rv"><summary>Every number comes from these calls (${r.sources.length})</summary>
    <ul>${r.sources.map((s) => `<li><b>${esc(s.label)}</b> <code>${esc(s.url)}</code></li>`).join('')}</ul>
    <p class="muted">Data by CoinGecko (onchain API, Analyst plan). The key stays on the server; these are the request URLs without it. To replay one: <code>curl -H "x-cg-pro-api-key: YOUR_KEY" "&lt;url&gt;"</code></p>
  </details>`;

  $('#live')?.addEventListener('click', () => go(r.wallet, { push: false, live: true }));
  $('#copy')?.addEventListener('click', async (ev) => { await navigator.clipboard.writeText(location.origin + '/?w=' + r.wallet); ev.target.textContent = 'Copied'; });
  shareCard(r, betsLine);
  el.classList.remove('reveal'); void el.offsetWidth; el.classList.add('reveal');
  if (window.Motion) window.Motion.result(el, g.band.key); else countUp(el.querySelector('.headline .big'));
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

// Share card: a 1200x675 PNG drawn on a canvas from the result on the page. Only same-origin art is drawn
// (no token logos), so the canvas stays exportable.
const CARD_ART = { mostly: 'solly-shock', none: 'solly-sad' };
const CARD_PILL = { mostly: '#FF5C9E', partly: '#FFD43B', barely: '#2FF0AE', none: '#DCE7F5' };

function shareCard(r, betsLine) {
  const cv = $('#sharecard');
  if (!cv?.getContext) return;
  const ready = drawCard(cv, r, betsLine).catch(() => { cv.closest('.sharecardrow').hidden = true; });
  const blob = async () => { await ready; return new Promise((ok) => cv.toBlob(ok, 'image/png')); };
  $('#saveimg').addEventListener('click', async () => {
    const b = await blob();
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `just-sol-${r.wallet.slice(0, 6)}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  const copy = $('#copyimg');
  if (navigator.clipboard?.write && window.ClipboardItem) {
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      // The promise form keeps the user gesture alive in Safari while the PNG is encoded.
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob() })]); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Copy blocked, use Save'; }
    });
  }
}

async function drawCard(cv, r, betsLine) {
  const W = 1200, H = 675, c = cv.getContext('2d'), k = r.grade.band.key;
  const DISPLAY = "'DynaPuff', 'Figtree', system-ui, sans-serif", BODY = "'Figtree', system-ui, sans-serif", MONO = "'JetBrains Mono', ui-monospace, monospace";
  // Canvas text does not trigger web font loads by itself: ask for each face, then wait for all of them.
  await Promise.all([`700 100px ${DISPLAY}`, `800 30px ${BODY}`, `700 26px ${MONO}`].map((f) => document.fonts.load(f))).catch(() => {});
  await document.fonts.ready;
  const art = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = `/${CARD_ART[k] || 'solly'}.webp`; });
  const box = (x, y, w, h, rad) => { c.beginPath(); c.moveTo(x + rad, y); c.arcTo(x + w, y, x + w, y + h, rad); c.arcTo(x + w, y + h, x, y + h, rad); c.arcTo(x, y + h, x, y, rad); c.arcTo(x, y, x + w, y, rad); c.closePath(); };
  const sky = c.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#7CC8FF'); sky.addColorStop(1, '#45AEFF');
  c.fillStyle = sky; c.fillRect(0, 0, W, H);
  c.fillStyle = '#1B74DB'; box(40, 52, 1120, 595, 44); c.fill();
  c.fillStyle = '#FFFCF4'; box(40, 40, 1120, 595, 44); c.fill();
  if (art) {
    const s = Math.min(400 / art.width, 450 / art.height), w = art.width * s, h = art.height * s;
    c.drawImage(art, 1120 - w, 100 + (450 - h) / 2, w, h);
  }
  c.textBaseline = 'alphabetic'; c.fillStyle = '#0B1B45';
  c.font = `700 40px ${DISPLAY}`; c.fillText('Just SOL?', 96, 118);
  const bw = c.measureText('Just SOL?').width;
  c.font = `700 22px ${MONO}`; c.fillStyle = '#55668C'; c.fillText(short(r.wallet), 96 + bw + 22, 116);
  c.fillStyle = '#0B1B45'; c.font = `700 190px ${DISPLAY}`; c.fillText(pct(r.justSol), 88, 318);
  c.font = `700 34px ${BODY}`; c.fillText("of this wallet's swings are just SOL", 96, 374);
  c.font = `700 50px ${DISPLAY}`; c.fillStyle = '#1B74DB'; c.fillText(betsLine, 96, 456);
  c.font = `800 28px ${BODY}`;
  const label = r.grade.band.label, pw = c.measureText(label).width + 52;
  c.fillStyle = CARD_PILL[k] || '#DCE7F5'; box(96, 486, pw, 56, 28); c.fill();
  c.fillStyle = '#0B1B45'; c.fillText(label, 122, 524);
  c.font = `600 22px ${BODY}`; c.fillStyle = '#55668C'; c.fillText('hedge grade, tested on weeks it never saw', 96 + pw + 18, 522);
  c.font = `700 26px ${MONO}`; c.fillStyle = '#0B1B45'; c.fillText('just-sol.pages.dev', 96, 598);
  c.font = `700 24px ${BODY}`; c.fillStyle = '#55668C'; c.textAlign = 'right'; c.fillText('Data by CoinGecko', 1104, 598); c.textAlign = 'left';
}

function coverageText(r) {
  if (r.unpricedCount > 0) return `, ${pct(r.coverage)} of the value we priced (${r.unpricedCount} more tokens were not priced: wallet too large)`;
  return r.coverage < 0.995 ? `, ${pct(r.coverage)} of the wallet's non-stable value` : '';
}

function verdict(r) {
  const v = verdictCore(r);
  return r.coverage < 0.7 ? `${v} (Based on ${pct(r.coverage)} of the wallet's value; the rest could not be graded.)` : v;
}

function verdictCore(r) {
  const k = r.grade.band.key, red = pct(r.grade.score), sol = r.hedge.swapUsd >= Math.max(1, 0.01 * r.hedge.targetUsd);
  if (k === 'mostly') return `Verdict: this wallet is mostly a SOL bet in disguise. A SOL hedge took out ${pct(r.grade.min)} to ${pct(r.grade.max)} of its swings in weeks it never saw${sol ? ', and part of it is a plain swap you can sign here' : ''}.`;
  if (k === 'partly') return `Verdict: SOL drives part of this wallet. A SOL hedge took out ${pct(r.grade.min)} to ${pct(r.grade.max)} of its swings; the rest is its coins' own risk.`;
  if (k === 'barely') return `Verdict: this wallet is mostly its own coins' risk. A SOL hedge would trim only a little (${red} in the weaker weeks).`;
  return 'Verdict: this wallet barely follows SOL. A SOL hedge will not protect it; only smaller positions will.';
}

function moveTitle(r) {
  const k = r.grade.band.key, t = usd(r.hedge.targetUsd);
  if (k === 'mostly' || k === 'partly') return `<h3>Take out ${t} of SOL exposure</h3>`;
  if (k === 'barely') return `<h3>A SOL hedge helps little here</h3><p>Most of this wallet's risk is its coins' own. If you still want to cut the SOL part, the size is ${t}:</p>`;
  return `<h3>A SOL hedge removes little here</h3><p>This wallet's coins barely follow SOL, so a SOL short leaves almost all of its risk in place, and the size of such a hedge cannot be measured reliably. The way to lower this wallet's risk is holding less of its biggest coin.</p>`;
}

function moveHtml(r) {
  const h = r.hedge;
  if (h.targetUsd < 1) return '<p>Nothing to hedge: this wallet has no measurable SOL exposure.</p>';
  const parts = [];
  const floor = Math.max(1, 0.01 * h.targetUsd);
  const showSwap = h.swapUsd >= floor;
  if (showSwap) {
    const CAP = 25000, one = Math.min(Math.round(h.swapUsd), CAP), n = Math.ceil(h.swapUsd / CAP);
    const actionUrl = `${location.origin}/api/actions/hedge?usd=${one}`;
    parts.push(`<div class="step swapstep"><img class="money" src="/solly-money.webp" alt="" width="150" height="147"><b>1. Swap ${usd(h.swapUsd)} of your SOL into USDC</b> (on Solana, through Jupiter; native SOL only, 0.02 SOL kept for fees). Same effect as a short of that size, with no funding, no margin and no liquidation. Your coins stay untouched.
      <div class="actions"><a class="btn" href="/sign?usd=${one}&w=${encodeURIComponent(r.wallet)}" target="_blank" rel="noopener">${n > 4 ? `Swap ${usd(one)} now` : n > 1 ? `Swap ${usd(one)} now (1 of ${n})` : 'Open the swap in your wallet'}</a><a class="btn ghost" href="https://jup.ag/swap/SOL-USDC" target="_blank" rel="noopener">Or swap on Jupiter</a><code class="mono small">${esc(actionUrl)}</code></div>
      <p class="muted">A Solana Action: the page builds an unsigned Jupiter swap, your wallet shows it, you sign or close it. Nothing is sent without your signature.${n > 4 ? ` One swap is capped at ${usd(CAP)} to keep price impact low, so a hedge this size takes many swaps. Go in steps: swap, re-run the check, swap again (the amount is editable on the sign page).` : n > 1 ? ` One swap is capped at ${usd(CAP)} to keep price impact low, so this hedge is ${n} swaps of up to ${usd(CAP)}; re-run the check between swaps.` : ''}</p></div>`);
  }
  const perp = showSwap ? h.perpUsd : h.targetUsd;
  if (perp >= floor) {
    const f = r.funding;
    parts.push(`<div class="step"><b>${showSwap ? `2. The other ${usd(perp)} needs` : `${parts.length + 1}. All ${usd(perp)} would need`} a SOL perp short</b>, because ${showSwap ? 'your SOL runs out' : 'this wallet holds little or no spare SOL'}. That happens off Solana (for example Hyperliquid) and we do not place it for you. It needs collateral and can be liquidated if SOL rallies while your coins lag.${f ? ` SOL funding over the last 30 days: ${f.sum30d >= 0 ? 'shorts received' : 'shorts paid'} ${pct(Math.abs(f.sum30d), 2)} of the position.` : ''}</div>`);
  }
  return parts.join('');
}

function foldChart(folds) {
  if (!folds?.length) return '';
  const w = 280, h = 70, bw = w / folds.length;
  const neg = Math.max(0, ...folds.map((f) => -f.reduction)), pos = Math.max(0.6, ...folds.map((f) => f.reduction));
  const scale = (h - 26) / (pos + neg);
  const y0 = h - 16 - neg * scale;
  const bars = folds.map((f, i) => {
    const v = f.reduction, bh = Math.abs(v) * scale, y = v >= 0 ? y0 - bh : y0;
    return `<rect x="${i * bw + 3}" y="${y}" width="${bw - 6}" height="${Math.max(1, bh)}" rx="2" class="${v >= 0 ? 'b-pos' : 'b-neg'}" style="--r:${i}"><title>Week of ${day(f.from)}: ${pct(v)} removed</title></rect>`;
  }).join('');
  return `<svg class="folds" viewBox="0 0 ${w} ${h}" role="img" aria-label="Share of swings removed in each test week"><line x1="0" x2="${w}" y1="${y0}" y2="${y0}" class="axis"/>${bars}<text x="0" y="${h - 2}" class="t">test weeks, oldest to newest: share of swings removed</text></svg>`;
}

function stackBar(justSol, direct, hidden) {
  const solPart = Math.max(0, Math.min(1, justSol)), ex = direct + hidden || 1;
  const d = solPart * (direct / ex), h = solPart * (hidden / ex), own = 1 - solPart;
  return `<div class="bar"><i class="b1" style="width:${d * 100}%"></i><i class="b2" style="width:${h * 100}%"></i><i class="b3" style="width:${own * 100}%"></i></div>
  <div class="legend"><span><i class="b1"></i>SOL you hold</span><span><i class="b2"></i>SOL hidden in coins</span><span><i class="b3"></i>coins' own risk</span></div>`;
}

const meter = (x) => `<span class="meter"><i style="width:${Math.max(2, x * 100)}%"></i></span> ${pct(x)}`;

function ungradedHtml(r) {
  if (!r.ungraded?.length) return '';
  const top = r.ungraded.filter((u) => !u.spam).slice(0, 6);
  const n = (r.ungradedCount ?? r.ungraded.length) - (r.spamCount || 0);
  const spam = r.spamCount ? ` Price not trusted: ${r.spamCount} token${r.spamCount === 1 ? '' : 's'}${r.spamUsd >= 1 ? ` (quoted at ${usd(r.spamUsd)})` : ''} with under $1k traded in 24h, usually spam or airdrops; left out of the totals.` : '';
  if (n <= 0) return spam ? `<p class="muted">${spam.trim()}</p>` : '';
  return `<p class="muted">Not graded: ${n} holding${n === 1 ? '' : 's'} worth ${usd(r.ungradedUsd)} (left out of every number above; no hedge is sized for them). ${top.map((u) => `${esc(u.symbol)} (${u.value != null ? usd(u.value) : 'no price'}: ${esc(u.reason)})`).join('; ')}${n > top.length ? '; ...' : ''}.${r.stableUsd >= 1 ? ` Stablecoins: ${usd(r.stableUsd)}.` : ''}${spam}</p>`;
}

window.addEventListener('popstate', () => { const w = new URLSearchParams(location.search).get('w'); if (w) go(w, { push: false }); });
boot();

function countUp(node) {
  if (!node || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const m = node.textContent.match(/^(\d+)%$/);
  if (!m) return;
  const end = +m[1], t0 = performance.now(), dur = 600;
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    node.textContent = Math.round(end * e) + '%';
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
