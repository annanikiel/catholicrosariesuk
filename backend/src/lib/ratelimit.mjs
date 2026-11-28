// Per-visitor limits, so one computer can't flood the forms (e.g. signing up hundreds of strangers'
// addresses, or sending a stream of contact messages).
//
// Counts are kept in the subscribers table under keys like "rate#subscribe#<hash>#<hour>". The IP address
// is stored only as a one-way scrambled hash, and each count deletes itself after the hour is over.
import { createHash } from 'node:crypto';
import { UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { clients } from './clients.mjs';

export const LIMITS = {
  subscribe: { max: 5, windowSeconds: 3600 }, // 5 sign-ups per hour from one computer
  contact: { max: 5, windowSeconds: 3600 }, // 5 contact messages per hour from one computer
};

// Returns true if this request is within the limit (and counts it), false if it's over.
export async function withinLimit(kind, ip) {
  const { max, windowSeconds } = LIMITS[kind];
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % windowSeconds);
  const who = createHash('sha256').update(`${process.env.TABLE_NAME}|${ip}`).digest('hex').slice(0, 32);
  try {
    await clients.dynamo.send(
      new UpdateItemCommand({
        TableName: process.env.TABLE_NAME,
        Key: { email: { S: `rate#${kind}#${who}#${windowStart}` } },
        UpdateExpression: 'ADD hits :one SET expiresAt = :exp',
        ConditionExpression: 'attribute_not_exists(hits) OR hits < :max',
        ExpressionAttributeValues: {
          ':one': { N: '1' },
          ':max': { N: String(max) },
          ':exp': { N: String(windowStart + windowSeconds + 60) },
        },
      }),
    );
    return true;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') return false;
    console.error('rate limit check failed; allowing the request', err);
    return true; // never block real people because of a problem with the counter
  }
}
