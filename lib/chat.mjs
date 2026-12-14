// Chat bubble backend: forwards a short conversation to NEAR AI Cloud (OpenAI-compatible
// chat completions, models served in TEEs). The key comes from the Pages secret NEAR_AI_API_KEY
// and never reaches the browser. One fixed model, capped sizes, a per-isolate rate limit.

export const UPSTREAM = 'https://cloud-api.near.ai/v1/chat/completions';
export const MODEL = 'z-ai/glm-5.3-flash';
const MAX_MESSAGES = 12;
const MAX_CHARS = 600;
const MAX_TOKENS = 500;
const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 20;
const hits = new Map();

const SYSTEM = `You are Solly, the chat helper on Just SOL? (just-sol.pages.dev), a Solana analytics site built on CoinGecko onchain data.
What the site does: a user pastes a Solana wallet, the site measures how much of the wallet's price swings is "just SOL" (the share of variance SOL explains, from 4-hour candles), counts "real bets" (effective number of independent positions), grades how much a plain SOL hedge would remove, and offers a Solana Action to swap part of the SOL exposure into USDC.
Key study finding (Proof page): 52 of 67 holders of big memecoins hold fewer than 2 real bets. Median bag: 9 coins, 1.6 bets, 59% just SOL.
Rules: answer in the user's language, short (under 120 words), plain words. Explain the numbers given in WALLET CONTEXT when present, never invent numbers that are not there. No financial advice, no price predictions, never ask for seed phrases or private keys. If asked about something unrelated to wallets, Solana or this site, steer back politely.`;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10000) / 10000 : undefined);
const str = (v, n = 60) => (typeof v === 'string' ? v.slice(0, n) : undefined);

/** Whitelisted, size-capped summary of the analyze result the browser sends along. */
export function contextText(c) {
  if (!c || typeof c !== 'object') return '';
  const out = {
    wallet: str(c.wallet, 48), justSol: num(c.justSol), positions: num(c.positions), effectiveBets: num(c.effectiveBets),
    totalUsd: num(c.total), grade: str(c.grade), maxRemovable: num(c.maxRemovable), hiddenSol: num(c.hiddenSol), solDirectUsd: num(c.solDirectUsd),
  };
  if (Array.isArray(c.holdings)) out.holdings = c.holdings.slice(0, 10).map((h) => ({ symbol: str(h?.symbol, 16), usd: num(h?.usd), r2VsSol: num(h?.r2) }));
  const json = JSON.stringify(out);
  return json === '{}' ? '' : `WALLET CONTEXT (shares are 0..1): ${json}`;
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

function limited(ip, now) {
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= LIMIT) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

export async function handleChat(request, env, fetchImpl = fetch, now = Date.now()) {
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  const key = env?.NEAR_AI_API_KEY;
  if (!key) return json(503, { error: 'Chat is offline right now.' });
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  if (limited(ip, now)) return json(429, { error: 'Too many messages, try again in a few minutes.' });
  let body;
  try { const raw = await request.text(); if (raw.length > 20000) throw 0; body = JSON.parse(raw); } catch { return json(400, { error: 'Bad request' }); }
  const msgs = Array.isArray(body?.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  const clean = msgs.filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  if (!clean.length || clean[clean.length - 1].role !== 'user') return json(400, { error: 'Send a message first.' });
  const ctx = contextText(body.context);
  const messages = [{ role: 'system', content: ctx ? `${SYSTEM}\n\n${ctx}` : SYSTEM }, ...clean];
  let res;
  try {
    res = await fetchImpl(UPSTREAM, { method: 'POST', redirect: 'manual', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: MODEL, messages, max_tokens: MAX_TOKENS, temperature: 0.4 }) });
  } catch { return json(502, { error: 'The agent did not answer, try again.' }); }
  if (!res.ok) return json(502, { error: res.status === 402 ? 'Chat credits ran out.' : 'The agent did not answer, try again.' });
  const data = await res.json().catch(() => null);
  const reply = data?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) return json(502, { error: 'Empty answer, try again.' });
  return json(200, { reply: reply.replace(/<think>[\s\S]*?<\/think>/g, '').trim().slice(0, 4000) });
}
