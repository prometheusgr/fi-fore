// Windows hands the mail app about 2,048 characters of a mailto; a shorter cap keeps a draft whole and stops a link packing a data dump (owner, 23 December 2026).
export const MAIL_DRAFT_MAX_LENGTH = 2000;

const MAX_ADDRESS_LENGTH = 254;
const LOCAL_PART = "[A-Za-z0-9._+-]+";
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
const SINGLE_ADDRESS = new RegExp(`^${LOCAL_PART}@(?:${DOMAIN_LABEL}\\.)+[A-Za-z]{2,}$`);
// A value as encodeURIComponent writes it: no raw separator a mail app could split a header on.
const DRAFT_VALUE = "[A-Za-z0-9\\-._~!'()*%]*";
const DRAFT_QUERY = new RegExp(`^(?:subject|body)=${DRAFT_VALUE}(?:&(?:subject|body)=${DRAFT_VALUE})?$`);
const MAILTO = /^mailto:([^?]*)(?:\?(.*))?$/i;
const LINE_BREAKER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export interface MailDraft {
  to: string;
  subject: string;
  body: string;
}

/** One plain address: no name part, no list, no encoded character */
export function isSingleMailAddress(value: string): boolean {
  return value.length <= MAX_ADDRESS_LENGTH && SINGLE_ADDRESS.test(value);
}

export function buildMailDraftUrl({ to, subject, body }: MailDraft): string {
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** No control, format or line-break character, which some mail apps read as a new header or show reversed */
export function isOneLineSubject(subject: string): boolean {
  return !LINE_BREAKER.test(subject);
}

function hasEachParamOnce(query: string): boolean {
  const keys = [...new URLSearchParams(query).keys()];
  return new Set(keys).size === keys.length;
}

/** The only mailto the desktop hands to the mail app: one address, at most a subject and a body, within MAIL_DRAFT_MAX_LENGTH (#2689) */
export function isSimpleMailDraftUrl(url: string): boolean {
  if (url.length > MAIL_DRAFT_MAX_LENGTH) return false;
  const [, address, query] = MAILTO.exec(url) ?? [];
  if (address === undefined || !isSingleMailAddress(address)) return false;
  if (query === undefined) return true;
  if (!DRAFT_QUERY.test(query) || !hasEachParamOnce(query)) return false;
  return isOneLineSubject(new URLSearchParams(query).get("subject") ?? "");
}
