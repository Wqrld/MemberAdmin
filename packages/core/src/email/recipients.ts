/**
 * Every mail goes to exactly one person (docs/privacy-mode.md): a campaign is
 * one message per member, so recipients never see each other. A list in the
 * address field would break that silently, so it is refused outright.
 */
export function assertSingleRecipient(address: string): void {
  if (/[,;]/.test(address) || (address.match(/@/g) ?? []).length !== 1) {
    throw new Error('An email message must have exactly one recipient');
  }
}

/** Extra headers may never add recipients (To, Cc, Bcc) to a message. */
export function withoutRecipientHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !/^(to|cc|bcc|resent-(to|cc|bcc))$/i.test(name.trim()),
    ),
  );
}
