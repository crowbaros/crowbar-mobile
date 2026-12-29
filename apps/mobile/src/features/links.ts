// Agent text is untrusted: the model may have read a hostile page. Only web and email addresses may
// leave the app, so custom schemes (ours included), `javascript:`, `file:`, `tel:` and `data:` never
// reach the system. A user name before the host is refused because it can pass for the real one.
const WEB = /^https?:\/\/[^\s/?#\\@]+(?:[/?#]\S*)?$/iu;
const EMAIL = /^mailto:[^\s?@]+@\S+$/iu;
const CONTROL = /\p{Cc}/u;

export function mayOpenLink(url: string): boolean {
  return !CONTROL.test(url) && (WEB.test(url) || EMAIL.test(url));
}
