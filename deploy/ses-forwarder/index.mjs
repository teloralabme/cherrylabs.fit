// AWS Lambda (Node.js 20+/22 runtime): forwards emails received by Amazon SES to your own inbox.
// Flow: SES receipt rule -> saves raw email to S3 -> invokes this Lambda -> re-sends via SES.
//
// Environment variables:
//   BUCKET        S3 bucket the receipt rule writes to
//   PREFIX        object key prefix set in the receipt rule (e.g. "inbound/"), may be empty
//   FORWARD_TO    comma-separated destination(s), e.g. "you@gmail.com"
//   FROM_ADDRESS  verified sender in SES, e.g. "forwarder@cherrylabs.fit"
//
// See docs/03-amazon-ses.md, part B.
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const s3 = new S3Client({});
const ses = new SESv2Client({});
const { BUCKET, PREFIX = '', FORWARD_TO, FROM_ADDRESS } = process.env;

const DROP_HEADERS = /^(return-path|sender|message-id|dkim-signature|x-ses-[\w-]+|reply-to|from):/i;

export const handler = async (event) => {
  const { mail } = event.Records[0].ses;
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: PREFIX + mail.messageId }));
  // latin1 keeps every byte intact, so 8-bit bodies and attachments survive the round-trip
  const raw = Buffer.from(await obj.Body.transformToByteArray()).toString('latin1');

  const split = raw.search(/\r?\n\r?\n/);
  const headerBlock = raw.slice(0, split);
  const body = raw.slice(split);
  const headers = headerBlock.split(/\r?\n(?=[^ \t])/); // keeps folded header lines together

  const find = (name) => headers.find((h) => h.toLowerCase().startsWith(name + ':'));
  const originalFrom = (find('from') || 'From: unknown').replace(/^from:\s*/i, '').replace(/\r?\n[ \t]+/g, ' ');
  const originalReplyTo = find('reply-to');
  const displayName = (originalFrom.match(/^"?([^"<]+?)"?\s*</) || [, originalFrom])[1].trim().replace(/"/g, '');

  const kept = headers.filter((h) => !DROP_HEADERS.test(h));
  kept.push(`From: "${displayName} (via forwarder)" <${FROM_ADDRESS}>`);
  kept.push(originalReplyTo || `Reply-To: ${originalFrom}`);

  const message = Buffer.from(kept.join('\r\n') + body, 'latin1');
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: FROM_ADDRESS,
      Destination: { ToAddresses: FORWARD_TO.split(',').map((s) => s.trim()) },
      Content: { Raw: { Data: message } },
    })
  );
  console.log(`Forwarded ${mail.messageId} from ${originalFrom} to ${FORWARD_TO}`);
  return { disposition: 'CONTINUE' };
};
