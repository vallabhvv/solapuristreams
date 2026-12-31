/** What a provider sends about an account; every part can be missing. */
export interface AccountAnswer {
  exp_date?: string | number | null;
  active_cons?: string | number | null;
  max_connections?: string | number | null;
}

interface KnownMeta {
  expiry_date?: string | null;
  active_cons?: string | number | null;
  max_connections?: string | number | null;
}

/** Unix seconds, or a date as text ("August 18, 2026 at 12:00 am"). */
function toMs(value: string | number | null | undefined): number | null {
  const text = String(value ?? '').trim().replace(' at ', ' ');
  if (!text || text === '0' || text === 'null') return null;
  const ms = /^\d{9,11}$/.test(text) ? Number(text) * 1000 : Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

const toCount = (value: string | number | null | undefined): number | null => {
  const n = value === null || value === undefined || String(value).trim() === '' ? NaN : Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/** Only what is known: the provider's fresh answer first, then what the last update brought. */
export function accountFacts(answer: AccountAnswer | null, meta: KnownMeta | null, now: number) {
  const expires = toMs(answer?.exp_date) ?? toMs(meta?.expiry_date);
  return {
    expires,
    daysLeft: expires === null ? null : Math.floor((expires - now) / 86_400_000),
    // The provider answered, and gave no end: an account without one.
    never: expires === null && answer !== null && 'exp_date' in answer && !('expiry' in answer) && answer.exp_date === null,
    max: toCount(answer?.max_connections) || toCount(meta?.max_connections) || null,
    // How many are taken changes all the time: only the fresh answer counts.
    active: toCount(answer?.active_cons),
  };
}
