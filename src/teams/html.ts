const namedEntities: Record<string, string> = {
  amp: '&',
  apos: "'",
  bull: '•',
  copy: '©',
  euro: '€',
  gt: '>',
  hellip: '…',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  raquo: '»',
  reg: '®',
  rdquo: '”',
  rsquo: '’',
  trade: '™',
};

const LINK = /<a\b[^>]*?\shref=(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi;

/** Convert Teams HTML message content to the plain text used by search. */
export function htmlToText(html: string): string {
  return stripTags(html.replace(LINK, (_, double: string | undefined, single: string | undefined, label: string) => linkText(double ?? single ?? '', label)));
}

/**
 * Teams may show a shortened URL as the label (`https://example.com/au…`), so the target only exists in `href`.
 * Returns HTML: the target when the label is that same URL cut short, `label (target)` when the label says something else.
 */
function linkText(href: string, labelHtml: string): string {
  const url = decodeEntities(href).trim();
  if (!/^https?:\/\//i.test(url)) return labelHtml;
  const label = stripTags(labelHtml);
  const target = href.trim().replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  // Teams adds a trailing slash to `href`; the label is what the sender typed.
  if (label.replace(/\/$/, '').toLowerCase() === url.replace(/\/$/, '').toLowerCase()) return labelHtml;
  return label === '' || isShortened(label, url) ? target : `${labelHtml} (${target})`;
}

/** Whether `label` is `url` without the scheme or with a part replaced by an ellipsis. */
function isShortened(label: string, url: string): boolean {
  const bare = (value: string) => value.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase();
  const [head = '', ...rest] = bare(label).split(/…|\.{3}/);
  const full = bare(url);
  if (rest.length === 0) return head === full;
  const tail = rest.join('…');
  return head !== '' && full.length >= head.length + tail.length && full.startsWith(head) && full.endsWith(tail);
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<\s*\/?\s*(?:br|p|div|li|h[1-6]|blockquote|pre|t[dhr])\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (entity, name: string) => {
    if (name[0] !== '#') {
      const decoded = namedEntities[name.toLowerCase()];
      return typeof decoded === 'string' ? decoded : entity;
    }

    const codePoint = name[1]?.toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return '\uFFFD';
    return String.fromCodePoint(codePoint);
  });
}
