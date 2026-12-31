import { seal } from './utils.js';

export const MUSTACHE_EXPR = seal(/{{[\w\W]*|^[\w\W]*}}/g);
export const ERB_EXPR = seal(/<%[\w\W]*|^[\w\W]*%>/g);
export const TMPLIT_EXPR = seal(/\${[\w\W]*/g);
// Any marker the three expressions above react to
export const TMPL_MARKER = seal(/{{|}}|\${|<%|%>/);
// Trailing characters that can begin a marker across a text-node boundary
export const TMPL_MARKER_TRAILING = seal(/[{}%$<]+$/g);
export const NON_WHITESPACE = seal(/[^\t\n\f\r ]/);
export const NUL = seal(/\u0000/g); // eslint-disable-line no-control-regex
export const DATA_ATTR = seal(/^data-[\-\w.\u00B7-\uFFFF]+$/); // eslint-disable-line no-useless-escape
export const ARIA_ATTR = seal(/^aria-[\-\w]+$/); // eslint-disable-line no-useless-escape
export const IS_ALLOWED_URI = seal(
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i // eslint-disable-line no-useless-escape
);
export const IS_SCRIPT_OR_DATA = seal(/^(?:\w+script|data):/i);
export const ATTR_WHITESPACE = seal(
  /[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205F\u3000]/g // eslint-disable-line no-control-regex
);
export const DOCTYPE_NAME = seal(/^html$/i);
export const CUSTOM_ELEMENT = seal(/^[a-z][.\w]*(-[.\w]+)+$/i);

// Markup-significant character probes used by _sanitizeElements.
// Shared module-level instances are safe despite the sticky /g flags:
// regExpTest() resets lastIndex before every call.
export const ELEMENT_MARKUP_PROBE = seal(/<[/\w!]/g);
export const COMMENT_MARKUP_PROBE = seal(/<[/\w]/g);
// Comment data the HTML serializer writes but the parser ends early, or that
// holds markup: a leading ">" or "->", "-->", "--!>", a trailing "<!-"
export const COMMENT_UNSAFE = seal(/<[/\w]|^-?>|--!?>|<!-$/g);
export const FALLBACK_TAG_CLOSE = seal(/<\/no(script|embed|frames)/i);
export const SELF_CLOSING_TAG = seal(/\/>/i);
// Comment closers and raw-text end tags inside an attribute value
export const ATTR_VALUE_BREAKOUT = seal(
  /((--!?|])>)|<\/(style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)/i
);
export const LEADING_WHITESPACE = seal(/^[\r\n\t ]+/);
// Characters a template expression is built from. Text and attribute values
// are scrubbed for expressions; an element or attribute name cannot be, so
// under SAFE_FOR_TEMPLATES a name holding one of these is refused.
export const TMPL_NAME_CHARS = seal(/[{}$%<]/);
