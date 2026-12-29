// Agent text is untrusted: the model may have read a hostile page. Only web and email addresses may
// leave the app, so custom schemes (ours included), `javascript:`, `file:`, `tel:` and `data:` never
// reach the system. A user name before the host is refused because it can pass for the real one.
const WEB = /^https?:\/\/[^\s/?#\\@]+(?:[/?#]\S*)?$/iu;
const EMAIL = /^mailto:[^\s?@]+@\S+$/iu;
const CONTROL = /\p{Cc}/u;

export function mayOpenLink(url: string): boolean {
  return !CONTROL.test(url) && (WEB.test(url) || EMAIL.test(url));
}

// A name alone counts only with a common web ending, because README.md and Node.js name files and projects.
const ADDRESS =
  /(?:https?:\/\/([^\s/?#]*)|\b(www\.[^\s/?#]+)|(?<![\w./-])((?:[\w-]+\.)+(?:(?:com|org|net|edu|gov|co|ac)\.[a-z]{2}|com|org|net|edu|gov|io|co|dev|app|ai|uk|eu|de))(?![\w-]|\.\w))\S*/giu;
const HOST = /^(?:https?:\/\/|mailto:[^@]*@)([^/?#]+)/iu;

function plainHost(host = "") {
  // No host name is longer, and the pattern takes quadratic time.
  return host
    .slice(0, 300)
    .toLowerCase()
    .replace(/^www\.|(?::\d+)?[^\p{L}\p{N}]*$/gu, "");
}

/** Whether a link's own words give another web address than the one it opens, or give one and open an email. */
export function posesAsAnotherSite(label: string, url: string): boolean {
  const host = plainHost(HOST.exec(url)?.[1]);
  const email = EMAIL.test(url);
  const visible = label.replace(/\p{Cf}/gu, "");
  return [...visible.matchAll(ADDRESS)].some(({ index, 1: address, 2: www, 3: name }) => {
    const partOfEmail = visible[index - 1] === "@";
    return plainHost(address ?? www ?? name) !== host || (email && !partOfEmail);
  });
}
