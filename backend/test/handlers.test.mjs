import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakes, post } from './fakes.mjs';
import { handler as contact } from '../src/contact.mjs';
import { handler as subscribe } from '../src/subscribe.mjs';
import { handler as confirm } from '../src/confirm.mjs';
import { handler as unsubscribe } from '../src/unsubscribe.mjs';

let table, sent;
beforeEach(() => ({ table, sent } = installFakes()));

const body = (res) => JSON.parse(res.body);
const linkParams = (text) => {
  const url = new URL(text.match(/https:\/\/catholicrosaries\.uk\/newsletter-confirm\.html\S+/)[0]);
  return { e: url.searchParams.get('e'), t: url.searchParams.get('t') };
};

// ---------- contact ----------
test('contact: emails the owner with Reply-To set to the sender', async () => {
  const res = await contact(post({ name: 'Mary', email: 'Mary@Example.com', message: 'Hello!\nDo you make tenners?', elapsedMs: 8000 }));
  assert.equal(res.statusCode, 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].Destination.ToAddresses, ['owner@example.com']);
  assert.deepEqual(sent[0].ReplyToAddresses, ['mary@example.com']);
  assert.match(sent[0].Content.Simple.Subject.Data, /Mary/);
  assert.match(sent[0].Content.Simple.Body.Text.Data, /Do you make tenners\?/);
});

test('contact: rejects bad input', async () => {
  assert.equal(body(await contact(post({ name: '', email: 'a@b.co', message: 'x', elapsedMs: 9000 }))).error, 'invalid-name');
  assert.equal(body(await contact(post({ name: 'A', email: 'nope', message: 'x', elapsedMs: 9000 }))).error, 'invalid-email');
  assert.equal(body(await contact(post({ name: 'A', email: 'a@b.co', message: '  ', elapsedMs: 9000 }))).error, 'invalid-message');
  assert.equal(sent.length, 0);
});

test('contact: header injection in the name is flattened', async () => {
  await contact(post({ name: 'Eve\r\nBcc: x@evil.test', email: 'eve@example.com', message: 'hi', elapsedMs: 9000 }));
  assert.doesNotMatch(sent[0].Content.Simple.Subject.Data, /[\r\n]/);
});

test('contact: honeypot and too-fast submissions are silently dropped', async () => {
  assert.equal((await contact(post({ name: 'Bot', email: 'b@b.co', message: 'buy', website: 'http://spam', elapsedMs: 9000 }))).statusCode, 200);
  assert.equal((await contact(post({ name: 'Bot', email: 'b@b.co', message: 'buy', elapsedMs: 200 }))).statusCode, 200);
  assert.equal(sent.length, 0);
});

test('contact: SES failure returns 500', async () => {
  const { setClients } = await import('../src/lib/clients.mjs');
  setClients({ ses: { send: async () => { throw new Error('boom'); } } });
  const orig = console.error; console.error = () => {};
  const res = await contact(post({ name: 'A', email: 'a@b.co', message: 'hi', elapsedMs: 9000 }));
  console.error = orig;
  assert.equal(res.statusCode, 500);
});

// ---------- newsletter: full double opt-in round trip ----------
test('subscribe -> confirm -> unsubscribe', async () => {
  let res = await subscribe(post({ email: 'Joseph@Example.com', elapsedMs: 5000 }));
  assert.equal(res.statusCode, 200);
  assert.equal(table.get('joseph@example.com').status.S, 'pending');
  assert.ok(table.get('joseph@example.com').expiresAt);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].Destination.ToAddresses, ['joseph@example.com']);

  const { e, t } = linkParams(sent[0].Content.Simple.Body.Text.Data);

  // Wrong token is refused.
  assert.equal((await confirm(post({ e, t: 'wrong' }))).statusCode, 404);

  res = await confirm(post({ e, t }));
  assert.equal(res.statusCode, 200);
  const item = table.get('joseph@example.com');
  assert.equal(item.status.S, 'confirmed');
  assert.equal(item.expiresAt, undefined);

  // A welcome letter goes out, with a personal unsubscribe link and one-click headers.
  assert.equal(sent.length, 2);
  const welcome = sent[1];
  assert.deepEqual(welcome.Destination.ToAddresses, ['joseph@example.com']);
  assert.match(welcome.Content.Simple.Subject.Data, /Welcome/);
  assert.match(welcome.Content.Simple.Body.Text.Data, /unsubscribe\.html\?e=/);
  const headers = Object.fromEntries(welcome.Content.Simple.Headers.map((h) => [h.Name, h.Value]));
  assert.match(headers['List-Unsubscribe'], /^<https:\/\/api\.example\.com\/unsubscribe\?e=.+&t=.+>$/);
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');

  // Link can only be used once, and no second welcome is sent.
  assert.equal((await confirm(post({ e, t }))).statusCode, 404);
  assert.equal(sent.length, 2);

  // Signing up again while confirmed keeps them confirmed and sends an "already subscribed" note, once a day at most.
  await subscribe(post({ email: 'joseph@example.com', elapsedMs: 5000 }));
  assert.equal(sent.length, 3);
  assert.match(sent[2].Content.Simple.Subject.Data, /already subscribed/);
  assert.ok(sent[2].Content.Simple.Headers.some((h) => h.Name === 'List-Unsubscribe'));
  await subscribe(post({ email: 'joseph@example.com', elapsedMs: 5000 }));
  assert.equal(sent.length, 3);
  assert.equal(table.get('joseph@example.com').status.S, 'confirmed');

  // Unsubscribe with the wrong token is refused; with the right one (one-click, query string) it deletes.
  const unsubToken = item.unsubscribeToken.S;
  assert.equal((await unsubscribe({ queryStringParameters: { e, t: 'nope' } })).statusCode, 404);
  res = await unsubscribe({
    queryStringParameters: { e, t: unsubToken },
    body: 'List-Unsubscribe=One-Click',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(table.has('joseph@example.com'), false);
});

test('unsubscribe: works from the unsubscribe page (JSON body)', async () => {
  await subscribe(post({ email: 'anne@example.com', elapsedMs: 5000 }));
  const { e } = linkParams(sent[0].Content.Simple.Body.Text.Data);
  const res = await unsubscribe(post({ e, t: table.get('anne@example.com').unsubscribeToken.S }));
  assert.equal(res.statusCode, 200);
  assert.equal([...table.keys()].filter((k) => !k.startsWith('rate#')).length, 0);
});

test('subscribe: does not re-send a confirmation within 10 minutes', async () => {
  await subscribe(post({ email: 'clare@example.com', elapsedMs: 5000 }));
  await subscribe(post({ email: 'clare@example.com', elapsedMs: 5000 }));
  assert.equal(sent.length, 1);
});

test('subscribe: resends after 10 minutes with a fresh token, keeping the unsubscribe token', async () => {
  await subscribe(post({ email: 'clare@example.com', elapsedMs: 5000 }));
  const first = structuredClone(table.get('clare@example.com'));
  table.get('clare@example.com').confirmSentAt.N = String(Date.now() - 11 * 60 * 1000);
  await subscribe(post({ email: 'clare@example.com', elapsedMs: 5000 }));
  const second = table.get('clare@example.com');
  assert.equal(sent.length, 2);
  assert.notEqual(second.confirmToken.S, first.confirmToken.S);
  assert.equal(second.unsubscribeToken.S, first.unsubscribeToken.S);
});

test('confirm: expired links are refused', async () => {
  await subscribe(post({ email: 'pat@example.com', elapsedMs: 5000 }));
  const { e, t } = linkParams(sent[0].Content.Simple.Body.Text.Data);
  table.get('pat@example.com').expiresAt.N = String(Math.floor(Date.now() / 1000) - 1);
  assert.equal((await confirm(post({ e, t }))).statusCode, 404);
});

test('subscribe: invalid email and bots', async () => {
  assert.equal(body(await subscribe(post({ email: 'not-an-email', elapsedMs: 5000 }))).error, 'invalid-email');
  assert.equal((await subscribe(post({ email: 'bot@example.com', website: 'x', elapsedMs: 5000 }))).statusCode, 200);
  assert.equal(sent.length, 0);
  assert.equal([...table.keys()].filter((k) => !k.startsWith('rate#')).length, 0);
});

test('malformed requests do not crash', async () => {
  for (const fn of [contact, subscribe, confirm, unsubscribe]) {
    const res = await fn({ body: '{not json', headers: { 'content-type': 'application/json' } });
    assert.ok([400, 404].includes(res.statusCode));
    const res2 = await fn({});
    assert.ok([400, 404].includes(res2.statusCode));
  }
});

test('confirm: still subscribed if the welcome letter fails to send', async () => {
  await subscribe(post({ email: 'rose@example.com', elapsedMs: 5000 }));
  const { e, t } = linkParams(sent[0].Content.Simple.Body.Text.Data);
  const { setClients } = await import('../src/lib/clients.mjs');
  setClients({ ses: { send: async () => { throw new Error('ses down'); } } });
  const orig = console.error; console.error = () => {};
  const res = await confirm(post({ e, t }));
  console.error = orig;
  assert.equal(res.statusCode, 200);
  assert.equal(table.get('rose@example.com').status.S, 'confirmed');
});

test('email templates: no placeholders or formatting marks left over', async () => {
  const { confirmationEmail, welcomeEmail, alreadySubscribedEmail } = await import('../src/lib/emails.mjs');
  const c = confirmationEmail({ confirmUrl: 'https://catholicrosaries.uk/newsletter-confirm.html?e=x&t=y' });
  const w = welcomeEmail({ siteUrl: 'https://catholicrosaries.uk', apiUrl: 'https://api.example.com', email: 'a@b.co', token: 'tok' });
  const a = alreadySubscribedEmail({ siteUrl: 'https://catholicrosaries.uk', apiUrl: 'https://api.example.com', email: 'a@b.co', token: 'tok' });
  for (const m of [c, w, a]) {
    for (const part of [m.subject, m.text, m.html]) {
      assert.doesNotMatch(part, /\{\w+\}/, 'unfilled placeholder');
      assert.doesNotMatch(part, /\*\w/, 'leftover * formatting');
    }
  }
  assert.match(c.html, /href="https:\/\/catholicrosaries\.uk\/newsletter-confirm\.html\?e=x&amp;t=y"/);
});

test('rate limit: one computer can make 5 sign-ups and 5 contact messages an hour', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await subscribe(post({ email: `p${i}@example.com`, elapsedMs: 5000 }))).statusCode, 200);
  const res = await subscribe(post({ email: 'p6@example.com', elapsedMs: 5000 }));
  assert.equal(res.statusCode, 429);
  assert.equal(body(res).error, 'too-many-requests');
  assert.equal(sent.length, 5);
  // A different computer is unaffected.
  assert.equal((await subscribe(post({ email: 'p7@example.com', elapsedMs: 5000 }, { requestContext: { http: { sourceIp: '198.51.100.7' } } }))).statusCode, 200);
  for (let i = 0; i < 5; i++) assert.equal((await contact(post({ name: 'A', email: 'a@b.co', message: 'hi', elapsedMs: 9000 }))).statusCode, 200);
  assert.equal((await contact(post({ name: 'A', email: 'a@b.co', message: 'hi', elapsedMs: 9000 }))).statusCode, 429);
  // IP addresses are never stored as they are.
  assert.ok([...table.keys()].every((k) => !k.includes('203.0.113.9')));
});

test('contact: the owner\'s copy does not include the visitor\'s IP address', async () => {
  await contact(post({ name: 'Mary', email: 'mary@example.com', message: 'Hello', elapsedMs: 8000 }));
  assert.doesNotMatch(sent[0].Content.Simple.Body.Text.Data, /203\.0\.113\.9/);
});
