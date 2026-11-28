// POST /subscribe — first step of double opt-in: stores a pending subscriber and emails a confirmation link.
import { GetItemCommand, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { clients } from './lib/clients.mjs';
import { ok, badRequest, serverError, json, parseBody, sourceIp } from './lib/http.mjs';
import { normaliseEmail, looksLikeSpam } from './lib/validate.mjs';
import { newToken, linkWithToken } from './lib/tokens.mjs';
import { sendEmail, confirmationEmail, alreadySubscribedEmail } from './lib/emails.mjs';
import { withinLimit } from './lib/ratelimit.mjs';

export const PENDING_TTL_SECONDS = 7 * 24 * 60 * 60; // unconfirmed sign-ups are deleted after 7 days
const RESEND_AFTER_MS = 10 * 60 * 1000; // don't email the same address more than once every 10 minutes
const NOTICE_AFTER_MS = 24 * 60 * 60 * 1000; // "you're already subscribed" at most once a day per address

export async function handler(event) {
  const body = parseBody(event);
  if (looksLikeSpam(body, 1500)) return ok();

  const email = normaliseEmail(body.email);
  if (!email) return badRequest('invalid-email');

  if (!(await withinLimit('subscribe', sourceIp(event)))) return json(429, { error: 'too-many-requests' });

  const table = process.env.TABLE_NAME;
  const now = Date.now();

  try {
    const { Item: existing } = await clients.dynamo.send(
      new GetItemCommand({ TableName: table, Key: { email: { S: email } }, ConsistentRead: true }),
    );

    // Already subscribed: the page says "check your inbox" either way, so the form can't be used to find out
    // who subscribes. The inbox's owner gets a short note instead (at most once a day).
    if (existing?.status?.S === 'confirmed') {
      if (now - Number(existing.noticeSentAt?.N || 0) >= NOTICE_AFTER_MS) {
        await clients.dynamo.send(
          new UpdateItemCommand({
            TableName: table,
            Key: { email: { S: email } },
            UpdateExpression: 'SET noticeSentAt = :now',
            ConditionExpression: '#s = :confirmed',
            ExpressionAttributeNames: { '#s': 'status' },
            ExpressionAttributeValues: { ':now': { N: String(now) }, ':confirmed': { S: 'confirmed' } },
          }),
        );
        try {
          const host = event.requestContext?.domainName;
          const apiUrl = process.env.API_URL || (host ? `https://${host}` : '');
          await sendEmail(alreadySubscribedEmail({ siteUrl: process.env.SITE_URL, apiUrl, email, token: existing.unsubscribeToken.S }));
        } catch (err) {
          console.error('subscribe: "already subscribed" note not sent', err);
        }
      }
      return ok();
    }
    if (existing?.status?.S === 'pending' && now - Number(existing.confirmSentAt?.N || 0) < RESEND_AFTER_MS) {
      return ok();
    }

    const confirmToken = newToken();
    await clients.dynamo.send(
      new PutItemCommand({
        TableName: table,
        Item: {
          email: { S: email },
          status: { S: 'pending' },
          confirmToken: { S: confirmToken },
          unsubscribeToken: { S: existing?.unsubscribeToken?.S || newToken() },
          createdAt: { S: new Date(now).toISOString() },
          confirmSentAt: { N: String(now) },
          expiresAt: { N: String(Math.floor(now / 1000) + PENDING_TTL_SECONDS) },
        },
        // Never overwrite someone who confirmed in the meantime.
        ConditionExpression: 'attribute_not_exists(email) OR #s <> :confirmed',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':confirmed': { S: 'confirmed' } },
      }),
    );

    const confirmUrl = linkWithToken(process.env.SITE_URL, 'newsletter-confirm.html', email, confirmToken);
    await sendEmail({ to: email, ...confirmationEmail({ confirmUrl }) });
    return ok();
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') return ok();
    console.error('subscribe: failed', err);
    return serverError();
  }
}
