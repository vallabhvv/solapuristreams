import { afterAll, describe, expect, it } from 'vitest';
import i18n, { SUPPORTED_LOCALES } from '../index';

describe('languages loaded on demand', () => {
  afterAll(async () => {
    await i18n.changeLanguage('en');
  });

  it('starts with English only', () => {
    expect(Object.keys(i18n.store.data)).toEqual(['en']);
  });

  it('loads every language when it is chosen', async () => {
    for (const { code } of SUPPORTED_LOCALES) {
      await i18n.changeLanguage(code);
      const locale = (await import(`../locales/${code}.json`)).default;
      expect(i18n.t('common:cancel')).toBe(locale.common.cancel);
      expect(i18n.t('settings:sources.uaAppDefault')).toBe(locale.settings.sources.uaAppDefault);
    }
  });
});
