// Email content and sending via Amazon SES (v2 API).
//
// The wording of the sign-up emails lives in src/emails/*.json, so it can be edited without touching code:
//   confirmation.json  the "please confirm your subscription" email
//   welcome.json       sent once someone has confirmed
//   already-subscribed.json  sent if someone signs up again with an address that's already subscribed
// Inside the text: *italic*, **bold**, [link text](https://...), and placeholders such as {confirmUrl}.
import { readFileSync } from 'node:fs';
import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { clients } from './clients.mjs';
import { linkWithToken, encodeEmail } from './tokens.mjs';

export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function sendEmail({ to, replyTo, subject, text, html, headers }) {
  const simple = {
    Subject: { Data: subject, Charset: 'UTF-8' },
    Body: { Text: { Data: text, Charset: 'UTF-8' } },
  };
  if (html) simple.Body.Html = { Data: html, Charset: 'UTF-8' };
  if (headers?.length) simple.Headers = headers;

  const input = {
    FromEmailAddress: process.env.FROM_ADDRESS,
    Destination: { ToAddresses: [to] },
    Content: { Simple: simple },
  };
  if (replyTo) input.ReplyToAddresses = [replyTo];
  if (process.env.CONFIGURATION_SET) input.ConfigurationSetName = process.env.CONFIGURATION_SET;
  return clients.ses.send(new SendEmailCommand(input));
}

export function contactEmail({ name, email, message, when }) {
  return {
    subject: `Website message from ${name}`,
    text: [
      `New message from the CatholicRosaries.uk contact form.`,
      ``,
      `Name:  ${name}`,
      `Email: ${email}`,
      `Sent:  ${when}`,
      ``,
      `----------------------------------------`,
      message,
      `----------------------------------------`,
      ``,
      `Just press Reply to answer ${name} directly.`,
    ].join('\n'),
  };
}

// ---------- Look of every email (sign-up emails and newsletters) ----------
// One typeface and one text size throughout; only headings are larger and the footer smaller.
const FONT = "Georgia,'Times New Roman',serif";
const P = `margin:0 0 18px;font-family:${FONT};font-size:17px;line-height:1.6;color:#4A3240;`;
const LINK = 'color:#A8324E;';

export function layout(innerHtml) {
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#FFF8F3;font-family:${FONT};color:#2A0B14;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFF8F3;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #F0E3DE;border-radius:24px;">
<tr><td style="padding:36px 32px;font-family:${FONT};font-size:17px;line-height:1.6;color:#4A3240;">
<p style="margin:0 0 24px;font-family:${FONT};font-size:22px;line-height:1.3;color:#2A0B14;">Catholic Rosaries <span style="color:#A8324E;">UK</span></p>
${innerHtml}
</td></tr></table>
</td></tr></table>
</body></html>`;
}

// ---------- Emails written in src/emails/*.json ----------

const templateCache = {};
export function loadTemplate(name) {
  if (!templateCache[name]) {
    templateCache[name] = JSON.parse(readFileSync(new URL(`../emails/${name}.json`, import.meta.url), 'utf8'));
  }
  return templateCache[name];
}

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

// Text for the HTML version: formatting, links, and placeholder addresses shown as links.
function toHtml(text, vars) {
  let s = escapeHtml(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${url}" style="${LINK}">${label}</a>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
  return s.replace(/\{(\w+)\}/g, (m, k) => {
    if (!(k in vars)) return m;
    const v = escapeHtml(vars[k]);
    return /^https?:/.test(vars[k]) ? `<a href="${v}" style="${LINK}word-break:break-all;">${v}</a>` : v;
  });
}

// Text for the plain-text version: formatting marks removed, links written out.
const toText = (text, vars) =>
  fill(text, vars)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1');

export function renderTemplate(t, vars = {}) {
  const html = [];
  const text = [];
  if (t.heading) {
    html.push(`<h1 style="margin:0 0 18px;font-family:${FONT};font-weight:400;font-size:28px;line-height:1.25;color:#2A0B14;">${toHtml(t.heading, vars).replace(/<em>/g, '<em style="color:#A8324E;">')}</h1>`);
    text.push(toText(t.heading, vars));
  }
  for (const p of t.paragraphs || []) { html.push(`<p style="${P}">${toHtml(p, vars)}</p>`); text.push(toText(p, vars)); }
  if (t.button) {
    const url = escapeHtml(fill(t.button.url, vars));
    html.push(`<p style="margin:6px 0 24px;"><a href="${url}" style="display:inline-block;background:#2A0B14;color:#FFF8F3;text-decoration:none;font-family:${FONT};font-size:17px;font-weight:700;padding:14px 28px;border-radius:999px;">${escapeHtml(t.button.label)}</a></p>`);
    text.push(`${toText(t.button.label, vars)}: ${fill(t.button.url, vars)}`);
  }
  for (const p of t.afterButton || []) { html.push(`<p style="${P}">${toHtml(p, vars)}</p>`); text.push(toText(p, vars)); }
  if (t.signoff?.length) {
    html.push(`<p style="${P}margin-bottom:0;">${t.signoff.map((l) => toHtml(l, vars)).join('<br>')}</p>`);
    text.push(t.signoff.map((l) => toText(l, vars)).join('\n'));
  }
  return { subject: toText(t.subject, vars), innerHtml: html.join('\n'), text: text.join('\n\n') };
}

export function confirmationEmail({ confirmUrl }) {
  const r = renderTemplate(loadTemplate('confirmation'), { confirmUrl });
  return { subject: r.subject, text: r.text, html: layout(r.innerHtml) };
}

// Footer and headers for anything sent to subscribers: a personal unsubscribe link, plus the
// List-Unsubscribe headers that make Gmail, Outlook and Apple Mail show their own Unsubscribe button.
export function withUnsubscribe({ subject, innerHtml, text }, { siteUrl, apiUrl, email, token }) {
  const pageUrl = linkWithToken(siteUrl, 'unsubscribe.html', email, token);
  const oneClick = `${apiUrl.replace(/\/+$/, '')}/unsubscribe?e=${encodeEmail(email)}&t=${encodeURIComponent(token)}`;
  const footerHtml = `
<hr style="border:none;border-top:1px solid #F0E3DE;margin:32px 0 16px;">
<p style="margin:0;font-family:${FONT};font-size:14px;line-height:1.5;color:#5A3A44;">You’re receiving this because you signed up at <a href="${escapeHtml(siteUrl)}" style="${LINK}">CatholicRosaries.uk</a>. <a href="${escapeHtml(pageUrl)}" style="${LINK}">Unsubscribe</a>.</p>`;
  return {
    to: email,
    subject,
    html: layout(innerHtml + footerHtml),
    text: `${text.trim()}\n\n--\nYou’re receiving this because you signed up at CatholicRosaries.uk.\nUnsubscribe: ${pageUrl}\n`,
    headers: [
      { Name: 'List-Unsubscribe', Value: `<${oneClick}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ],
  };
}

export function welcomeEmail({ siteUrl, apiUrl, email, token }) {
  const r = renderTemplate(loadTemplate('welcome'), { siteUrl });
  return withUnsubscribe(r, { siteUrl, apiUrl, email, token });
}

export function alreadySubscribedEmail({ siteUrl, apiUrl, email, token }) {
  const r = renderTemplate(loadTemplate('already-subscribed'), { siteUrl });
  return withUnsubscribe(r, { siteUrl, apiUrl, email, token });
}
