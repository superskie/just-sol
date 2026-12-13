// Just SOL? motion helper. Vanilla, no dependencies, UI only: it never touches data or numbers
// (count-ups always finish on the exact text the page rendered).
// Everything here is skipped under prefers-reduced-motion. If this file fails to load, the page stays fully visible:
// the "hidden until revealed" CSS only applies once this script has put .mo on <html>.
(() => {
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const hasIO = 'IntersectionObserver' in window;
  const on = () => !reduce.matches;
  const sync = () => root.classList.toggle('mo', on() && hasIO);
  sync();
  reduce.addEventListener?.('change', sync);

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const rand = (a, b) => a + Math.random() * (b - a);
  const COLORS = ['#FFD43B', '#FF5C9E', '#2FF0AE', '#7C5CFF', '#FFFFFF'];

  /* ---------- count-up: "83%", "1.7", "$9.02M", "-$12,345" ---------- */
  // Returns a start() function. The node shows the zero value until start() is called, and the original text at the end.
  function count(node, { dur = 900, delay = 0, done } = {}) {
    const text = node?.textContent ?? '';
    const m = text.match(/^(.*?)(\d[\d,]*(?:\.\d+)?)(.*)$/s);
    if (!node || !on() || !m) return () => done?.();
    const [, pre, num, post] = m;
    const end = parseFloat(num.replace(/,/g, '')), dec = (num.split('.')[1] || '').length, comma = num.includes(',');
    const fmt = (v) => pre + (comma ? v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec)) + post;
    node.textContent = fmt(0);
    let started = false;
    return () => {
      if (started) return;
      started = true;
      let t0;
      const tick = (t) => {
        if (!node.isConnected) return;
        t0 ??= t + delay;
        const k = clamp((t - t0) / dur);
        node.textContent = k < 1 ? fmt(end * (1 - Math.pow(1 - k, 4))) : text;
        if (k < 1) requestAnimationFrame(tick); else done?.();
      };
      requestAnimationFrame(tick);
    };
  }

  /* ---------- particles (Web Animations API, transform + opacity only) ---------- */
  let fx;
  const layer = () => (fx?.isConnected ? fx : (fx = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'fx', ariaHidden: 'true' }))));
  const SHAPES = ['star', 'dot', 'bar'];
  function piece(x, y, size, i) {
    const p = document.createElement('i');
    p.className = 'p ' + SHAPES[i % SHAPES.length];
    p.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px;background:${COLORS[i % COLORS.length]}`;
    layer().append(p);
    return p;
  }
  // small radial spark burst, for clicks and small wins
  function burst(x, y, { n = 8, spread = 54, size = 11, dur = 620 } = {}) {
    if (!on() || !Element.prototype.animate) return;
    const a0 = Math.random() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.28 + rand(-0.25, 0.25), d = spread * rand(0.55, 1.1), r = rand(-220, 220);
      const dx = Math.cos(a) * d, dy = Math.sin(a) * d;
      const p = piece(x, y, size * rand(0.7, 1.25), i);
      p.animate([
        { transform: 'translate(-50%, -50%) scale(.2)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px)) scale(1.15) rotate(${r * 0.7}deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.25) rotate(${r}deg)`, opacity: 0 },
      ], { duration: dur * rand(0.8, 1.2), easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'forwards' }).onfinish = () => p.remove();
    }
  }
  // confetti cannon: pieces fly up and out, then fall with gravity
  function confetti(x, y, { n = 70 } = {}) {
    if (!on() || !Element.prototype.animate) return;
    for (let i = 0; i < n; i++) {
      const a = rand(-2.75, -0.39), v = rand(260, 640), g = 900, T = rand(1.3, 2.0), r = rand(-720, 720);
      const vx = Math.cos(a) * v, vy = Math.sin(a) * v;
      const p = piece(x + rand(-40, 40), y + rand(-12, 12), rand(12, 22), i);
      const frames = [0, 0.2, 0.4, 0.6, 0.8, 1].map((k) => {
        const t = k * T;
        return { transform: `translate(calc(-50% + ${vx * t * 0.7}px), calc(-50% + ${vy * t + 0.5 * g * t * t}px)) rotate(${r * k}deg) scale(${k === 0 ? 0.3 : 1})`, opacity: k > 0.8 ? 0 : 1, offset: k };
      });
      p.animate(frames, { duration: T * 1000, easing: 'linear', fill: 'forwards', delay: rand(0, 140) }).onfinish = () => p.remove();
    }
  }

  /* ---------- scroll reveals and off-screen pausing ---------- */
  const LOOP_HOSTS = '.stage, .tickers, .sky, .ticket, .move, .share, .how, .proofhero, .status';
  const pauseIO = hasIO && new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('paused', !e.isIntersecting)), { rootMargin: '120px' });
  const revealIO = hasIO && new IntersectionObserver((es) => {
    let k = 0;
    for (const e of es) {
      if (!e.isIntersecting) continue;
      const t = e.target;
      t.style.setProperty('--i', k);
      t.classList.add('in');
      revealIO.unobserve(t);
      if (t.matches('.kpi')) count(t.querySelector('b'), { dur: 1100, delay: 150 + k * 90 })();
      k++;
    }
  }, { rootMargin: '0px 0px -9% 0px' });

  let tracked = [];
  function scan(scope = document, keep = false) {
    const found = [];
    scope.querySelectorAll('.kpi').forEach((k) => k.classList.add('rv'));
    scope.querySelectorAll('.rv:not(.in)').forEach((el) => { if (revealIO) revealIO.observe(el); else el.classList.add('in'); found.push(el); });
    scope.querySelectorAll(LOOP_HOSTS).forEach((el) => { pauseIO?.observe(el); found.push(el); });
    if (keep) tracked = found;
  }
  function whenVisible(el, cb) {
    if (!hasIO) return cb();
    const o = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { o.disconnect(); cb(); } }, { threshold: 0.2 });
    o.observe(el);
  }

  /* ---------- result reveal: called by app.js after it rendered #result ---------- */
  function result(el, key) {
    tracked.forEach((t) => { revealIO?.unobserve(t); pauseIO?.unobserve(t); });
    scan(el, true);
    const ticket = el.querySelector('.ticket');
    if (!ticket || !on()) return;
    const big = ticket.querySelector('.headline .big');
    const startBig = count(big, { dur: 1150, delay: 220, done: () => {
      big.classList.add('landed');
      const r = big.getBoundingClientRect(), x = r.left + Math.min(r.width, 520) / 2, y = r.top + r.height * 0.45;
      if (key === 'mostly') confetti(x, y);
      else if (key !== 'none') burst(x, y, { n: 14, spread: 170, size: 15, dur: 900 });
    } });
    const startFacts = [...ticket.querySelectorAll('.facts b')].map((b, i) => count(b, { dur: 900, delay: 780 + i * 120 }));
    whenVisible(ticket, () => { startBig(); startFacts.forEach((f) => f()); });
  }

  /* ---------- loading: rotating status lines ---------- */
  function quips(node, lines, every = 1900) {
    if (!node || !on() || !lines?.length) return;
    let i = 0;
    const id = setInterval(() => {
      if (!node.isConnected) return clearInterval(id);
      i = (i + 1) % lines.length;
      node.textContent = lines[i];
      node.classList.remove('swap'); void node.offsetWidth; node.classList.add('swap');
    }, every);
  }

  /* ---------- hero: pointer parallax, Solly hop, magnetic CTA (fine pointers only) ---------- */
  function hero() {
    const stage = document.querySelector('.stage');
    const bob = stage?.querySelector('.solly-bob');
    if (bob) {
      const hop = () => { if (on()) bob.classList.add('hop'); };
      bob.addEventListener('animationend', (e) => { if (e.animationName === 'hop') bob.classList.remove('hop'); });
      bob.addEventListener('click', (e) => { hop(); burst(e.clientX, e.clientY, { n: 10, spread: 80, size: 13 }); });
      if (fine) bob.addEventListener('pointerenter', hop);
    }
    if (!fine) return;
    if (stage) {
      let tx = 0, ty = 0, cx = 0, cy = 0, running = false;
      const step = () => {
        cx += (tx - cx) * 0.1; cy += (ty - cy) * 0.1;
        stage.style.setProperty('--px', cx.toFixed(3));
        stage.style.setProperty('--py', cy.toFixed(3));
        running = Math.abs(tx - cx) + Math.abs(ty - cy) > 0.002;
        if (running) requestAnimationFrame(step);
      };
      const kick = () => { if (!running && on()) { running = true; requestAnimationFrame(step); } };
      const host = stage.closest('.hero') || stage;
      host.addEventListener('pointermove', (e) => { tx = clamp((e.clientX / innerWidth - 0.5) * 2, -1, 1); ty = clamp((e.clientY / innerHeight - 0.5) * 2, -1, 1); kick(); }, { passive: true });
      host.addEventListener('pointerleave', () => { tx = ty = 0; kick(); });
    }
    const form = document.querySelector('#form'), btn = form?.querySelector('button');
    if (btn) {
      let r = null;
      form.addEventListener('pointerenter', () => { btn.style.translate = ''; r = btn.getBoundingClientRect(); });
      form.addEventListener('pointermove', (e) => {
        if (!r || !on()) return;
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const near = Math.abs(dx) < r.width * 0.95 && Math.abs(dy) < r.height * 1.2;
        btn.style.translate = near ? `${(dx * 0.22).toFixed(1)}px ${(dy * 0.3).toFixed(1)}px` : '';
      }, { passive: true });
      form.addEventListener('pointerleave', () => { btn.style.translate = ''; r = null; });
    }
  }

  // spark burst on every real button press
  document.addEventListener('pointerdown', (e) => {
    const t = e.target.closest?.('button:not(.link), .btn, .chip, nav a');
    if (t) burst(e.clientX, e.clientY, { n: 7, spread: 46, size: 10, dur: 520 });
  }, { passive: true });

  window.Motion = { on, count, burst, confetti, scan, result, quips };
  const init = () => { scan(); hero(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
