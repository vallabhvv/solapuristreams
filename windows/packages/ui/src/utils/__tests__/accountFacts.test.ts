import { describe, expect, it } from 'vitest';
import { accountFacts } from '../accountFacts';

const NOW = Date.UTC(2026, 11, 31);
const inDays = (n: number) => String((NOW + n * 86_400_000) / 1000);

describe('accountFacts', () => {
  it('prefers the fresh answer and falls back to the last update', () => {
    const facts = accountFacts({ exp_date: inDays(30), active_cons: '1', max_connections: '2' }, { expiry_date: inDays(3), max_connections: '5' }, NOW);
    expect(facts).toMatchObject({ daysLeft: 30, never: false, max: 2, active: 1 });
    expect(accountFacts(null, { expiry_date: 'August 18, 2027 at 12:00 am', max_connections: '5', active_cons: '4' }, NOW)).toMatchObject({ max: 5, active: null });
    expect(accountFacts({ exp_date: inDays(-2) }, null, NOW).daysLeft).toBeLessThan(0);
  });

  it('shows nothing the provider did not send', () => {
    expect(accountFacts(null, null, NOW)).toEqual({ expires: null, daysLeft: null, never: false, max: null, active: null });
    expect(accountFacts({ exp_date: null, max_connections: '0' }, null, NOW)).toMatchObject({ never: true, max: null });
    expect(accountFacts({ exp_date: undefined }, null, NOW).never).toBe(false);
  });
});
