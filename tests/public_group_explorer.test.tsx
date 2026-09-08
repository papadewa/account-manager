// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { GroupExplorer } from '../web/public/src/components/GroupExplorer';
import { PublicLanguageProvider } from '../web/public/src/i18n/PublicLanguage';

describe('illustrative website GROUP interaction', () => {
  it.each(['id','en'] as const)('switches example accounts with accessible selection in %s, without requests', async language => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const fetchSpy = vi.spyOn(globalThis,'fetch');
    try {
      await act(async () => root.render(<PublicLanguageProvider initialLanguage={language}><GroupExplorer /></PublicLanguageProvider>));
      const buttons = host.querySelectorAll('button');
      expect(buttons.length).toBe(3);
      expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
      await act(async () => buttons[1].click());
      expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
      expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelector('[aria-live=polite] h3')?.textContent).toContain('Canva');
      expect(host.querySelectorAll('.example-accounts>div>span').length).toBe(3);
      expect(host.textContent).toContain(language === 'id' ? 'bukan akun sungguhan' : 'not real accounts');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); host.remove(); fetchSpy.mockRestore(); }
  });
});
