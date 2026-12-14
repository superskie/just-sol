import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat, contextText, MODEL } from '../lib/chat.mjs';

const req = (body, ip = '1.1.1.1') => new Request('https://x/api/chat', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify(body) });

test('offline without key', async () => { assert.equal((await handleChat(req({}), {})).status, 503); });

test('forwards with fixed model, system prompt and context, strips think', async () => {
  let sent;
  const f = async (url, init) => { sent = { url, init, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ choices: [{ message: { content: '<think>x</think> Hello' } }] })); };
  const res = await handleChat(req({ messages: [{ role: 'system', content: 'evil' }, { role: 'user', content: 'hi' }], context: { justSol: 0.59, effectiveBets: 1.6, junk: 'x' } }, '2.2.2.2'), { NEAR_AI_API_KEY: 'k' }, f);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).reply, 'Hello');
  assert.equal(sent.body.model, MODEL);
  assert.equal(sent.body.messages.length, 2);
  assert.match(sent.body.messages[0].content, /WALLET CONTEXT.*0\.59/);
  assert.doesNotMatch(sent.body.messages[0].content, /junk/);
  assert.equal(sent.init.headers.authorization, 'Bearer k');
});

test('rejects when last message is not user', async () => {
  assert.equal((await handleChat(req({ messages: [{ role: 'assistant', content: 'a' }] }, '3.3.3.3'), { NEAR_AI_API_KEY: 'k' })).status, 400);
});

test('rate limit per ip', async () => {
  const f = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  let last;
  for (let i = 0; i < 21; i++) last = await handleChat(req({ messages: [{ role: 'user', content: 'q' }] }, '4.4.4.4'), { NEAR_AI_API_KEY: 'k' }, f, 1000);
  assert.equal(last.status, 429);
});

test('402 upstream maps to credits message', async () => {
  const res = await handleChat(req({ messages: [{ role: 'user', content: 'q' }] }, '5.5.5.5'), { NEAR_AI_API_KEY: 'k' }, async () => new Response('', { status: 402 }));
  assert.equal(res.status, 502); assert.match((await res.json()).error, /credits/);
});

test('contextText empty on junk', () => { assert.equal(contextText(null), ''); assert.equal(contextText({ a: 1 }), ''); });
