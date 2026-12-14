// Chat bubble: talks to /api/chat (NEAR AI Cloud behind a Pages Function). The conversation lives in this tab only.
(() => {
  const msgs = [];
  const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt) e.textContent = txt; return e; };
  const btn = el('button', 'chat-fab'); btn.type = 'button'; btn.setAttribute('aria-label', 'Ask Solly'); btn.innerHTML = '<img src="/solly.webp" alt="" width="44" height="44">';
  const panel = el('div', 'chat-panel'); panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Ask Solly');
  const head = el('div', 'chat-head'); head.append(el('strong', '', 'Ask Solly'), el('span', 'chat-sub', 'private AI on NEAR AI Cloud'));
  const close = el('button', 'chat-x', '\u00d7'); close.type = 'button'; close.setAttribute('aria-label', 'Close'); head.append(close);
  const log = el('div', 'chat-log');
  log.append(el('div', 'chat-msg bot', 'Hi, I am Solly. Scan a wallet, then ask me what the numbers mean. No financial advice.'));
  const form = el('form', 'chat-form'); const input = el('input'); input.maxLength = 600; input.placeholder = 'Ask about your bag...'; input.setAttribute('aria-label', 'Message');
  const send = el('button', '', 'Send'); send.type = 'submit'; form.append(input, send);
  panel.append(head, log, form); document.body.append(panel, btn);
  btn.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) input.focus(); };
  close.onclick = () => { panel.hidden = true; };
  const ctx = () => {
    const r = window.JustSolResult; if (!r || r.empty) return null;
    return { wallet: r.wallet, justSol: r.justSol, positions: r.positions, effectiveBets: r.effectiveBets, total: r.total, grade: r.grade?.band?.label || r.grade?.band?.key,
      maxRemovable: r.maxRemovable, hiddenSol: r.exposure?.hiddenSol, solDirectUsd: r.solDirectUsd,
      holdings: (r.holdings || []).slice(0, 10).map((h) => ({ symbol: h.symbol, usd: h.value, r2: h.r2 })) };
  };
  form.onsubmit = async (e) => {
    e.preventDefault(); const text = input.value.trim(); if (!text || send.disabled) return;
    input.value = ''; msgs.push({ role: 'user', content: text }); log.append(el('div', 'chat-msg me', text));
    const wait = el('div', 'chat-msg bot wait', 'Thinking...'); log.append(wait); log.scrollTop = log.scrollHeight; send.disabled = true;
    try {
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: msgs.slice(-12), context: ctx() }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.reply) { msgs.push({ role: 'assistant', content: data.reply }); wait.textContent = data.reply; wait.classList.remove('wait'); }
      else { msgs.pop(); wait.textContent = data.error || 'Something went wrong.'; wait.className = 'chat-msg err'; }
    } catch { msgs.pop(); wait.textContent = 'Network error, try again.'; wait.className = 'chat-msg err'; }
    send.disabled = false; log.scrollTop = log.scrollHeight;
  };
})();
