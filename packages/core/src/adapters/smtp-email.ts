import { createTransport, type Transporter } from 'nodemailer';
import { loadEnv } from '../config/env';
import { UpstreamError } from '../errors';
import type { EmailPort, OutboundEmail } from '../ports';
import { assertSingleRecipient, withoutRecipientHeaders } from '../email/recipients';

/**
 * SMTP adapter. Everything that sends mail goes through the `email` queue, so
 * this adapter only ever runs inside a worker and may fail loudly: BullMQ
 * retries with backoff.
 */
export class SmtpEmailAdapter implements EmailPort {
  private transporter: Transporter;

  constructor(transporter?: Transporter) {
    this.transporter = transporter ?? createTransport(loadEnv().SMTP_URL);
  }

  async send(message: OutboundEmail): Promise<{ providerMessageId?: string }> {
    const env = loadEnv();
    // One recipient per message, never Cc/Bcc: members must not see each other's address.
    assertSingleRecipient(message.to);
    const headers = message.headers ? withoutRecipientHeaders(message.headers) : undefined;
    try {
      const info = await this.transporter.sendMail({
        from: { name: message.fromName ?? env.MAIL_FROM_NAME, address: env.MAIL_FROM_ADDRESS },
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text ?? htmlToText(message.html),
        replyTo: message.replyTo,
        attachments: message.attachments,
        ...(headers ? { headers } : {}),
      });
      return { providerMessageId: info.messageId };
    } catch (error) {
      throw new UpstreamError('smtp', 'Failed to send message', error);
    }
  }
}

/** Deliberately naive: a readable fallback, not a rendering engine. */
function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Collects messages instead of sending them. Used by tests and `NODE_ENV=test`. */
export class InMemoryEmailAdapter implements EmailPort {
  readonly sent: OutboundEmail[] = [];

  async send(message: OutboundEmail): Promise<{ providerMessageId?: string }> {
    this.sent.push(message);
    return { providerMessageId: `mem-${this.sent.length}` };
  }
}
