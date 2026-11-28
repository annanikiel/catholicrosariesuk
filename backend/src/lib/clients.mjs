// AWS SDK clients, created once per Lambda container. Tests replace these via setClients().
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SESv2Client } from '@aws-sdk/client-sesv2';

export const clients = {
  dynamo: new DynamoDBClient({}),
  // Email can be sent through another region's SES account (SES_REGION), e.g. one with production access.
  ses: new SESv2Client(process.env.SES_REGION ? { region: process.env.SES_REGION } : {}),
};

export function setClients(overrides) {
  Object.assign(clients, overrides);
}
