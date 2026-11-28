// POST /subscribe/confirm — second step of double opt-in. Body: { e, t } from the confirmation link.
// Once confirmed, sends the welcome letter (wording in src/emails/welcome.json).
import { GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { clients } from './lib/clients.mjs';
import { ok, notFound, serverError, parseBody } from './lib/http.mjs';
import { normaliseEmail } from './lib/validate.mjs';
import { decodeEmail, tokensMatch } from './lib/tokens.mjs';
import { sendEmail, welcomeEmail } from './lib/emails.mjs';

export async function handler(event) {
  const body = parseBody(event);
  const email = normaliseEmail(decodeEmail(body.e));
  const token = typeof body.t === 'string' ? body.t : '';
  if (!email || !token) return notFound('invalid-link');

  const table = process.env.TABLE_NAME;
  let item;
  try {
    ({ Item: item } = await clients.dynamo.send(
      new GetItemCommand({ TableName: table, Key: { email: { S: email } }, ConsistentRead: true }),
    ));
    const expired = Number(item?.expiresAt?.N || 0) < Date.now() / 1000;
    if (!item || item.status?.S !== 'pending' || expired || !tokensMatch(item.confirmToken?.S, token)) {
      return notFound('invalid-link');
    }

    await clients.dynamo.send(
      new UpdateItemCommand({
        TableName: table,
        Key: { email: { S: email } },
        UpdateExpression: 'SET #s = :confirmed, confirmedAt = :now REMOVE confirmToken, expiresAt',
        ConditionExpression: 'confirmToken = :t',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':confirmed': { S: 'confirmed' },
          ':now': { S: new Date().toISOString() },
          ':t': { S: token },
        },
      }),
    );
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') return notFound('invalid-link');
    console.error('confirm: failed', err);
    return serverError();
  }

  // If the welcome letter can't be sent, they're still subscribed; the error is logged.
  try {
    const host = event.requestContext?.domainName;
    const apiUrl = process.env.API_URL || (host ? `https://${host}` : '');
    await sendEmail(welcomeEmail({ siteUrl: process.env.SITE_URL, apiUrl, email, token: item.unsubscribeToken.S }));
  } catch (err) {
    console.error('confirm: welcome email not sent', err);
  }
  return ok();
}
