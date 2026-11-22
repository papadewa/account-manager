/**
 * Provider registry for Director browser-session generation.
 *
 * Stored LLM accounts are Chromium profiles, not API credentials. Director must
 * therefore drive a tab/window that belongs to the selected account AND the
 * selected provider. Matching only by account/profile is unsafe because a tab
 * can navigate to a different LLM while keeping the same account metadata.
 */

export interface DirectorProvider {
  id: string;
  label: string;
  chatUrl: string;
  hosts: string[];
}

export interface DirectorTabCandidate {
  id: string;
  accountId?: string;
  profileId?: string;
  url?: string;
  active?: boolean;
  destroyed?: boolean;
}

const KNOWN_PROVIDERS: DirectorProvider[] = [
  {
    id: "dola",
    label: "Dola",
    chatUrl: "https://www.dola.com/chat/",
    hosts: ["dola.com"],
  },
  {
    id: "gemini",
    label: "Gemini",
    chatUrl: "https://gemini.google.com/app",
    hosts: ["gemini.google.com"],
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    chatUrl: "https://chatgpt.com/",
    hosts: ["chatgpt.com", "chat.openai.com"],
  },
  {
    id: "claude",
    label: "Claude",
    chatUrl: "https://claude.ai/new",
    hosts: ["claude.ai"],
  },
  {
    id: "grok",
    label: "Grok",
    chatUrl: "https://grok.com/",
    hosts: ["grok.com"],
  },
  {
    id: "qwen",
    label: "Qwen",
    chatUrl: "https://chat.qwen.ai/",
    hosts: ["qwen.ai", "chat.qwen.ai", "tongyi.aliyun.com"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    chatUrl: "https://chat.deepseek.com/",
    hosts: ["deepseek.com", "chat.deepseek.com"],
  },
  {
    id: "perplexity",
    label: "Perplexity",
    chatUrl: "https://www.perplexity.ai/",
    hosts: ["perplexity.ai"],
  },
  {
    id: "copilot",
    label: "Copilot",
    chatUrl: "https://copilot.microsoft.com/",
    hosts: ["copilot.microsoft.com"],
  },
  {
    id: "mistral",
    label: "Mistral / Le Chat",
    chatUrl: "https://chat.mistral.ai/chat",
    hosts: ["chat.mistral.ai", "mistral.ai"],
  },
];

export function normalizeHost(host: string): string {
  return String(host || "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

export function hostFromUrl(value?: string): string | null {
  if (!value || value === "about:blank") return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return normalizeHost(parsed.hostname);
  } catch {
    return null;
  }
}

export function providerMatchesUrl(value: string | undefined, provider: DirectorProvider): boolean {
  const host = hostFromUrl(value);
  if (!host) return false;
  return provider.hosts.some((candidate) => {
    const normalized = normalizeHost(candidate);
    return host === normalized || host.endsWith(`.${normalized}`);
  });
}

/**
 * Resolve the provider from the account's group URL.
 * Returns a generic provider for a valid but unknown host, and null when the
 * URL is missing/invalid so callers can fail clearly instead of silently
 * defaulting to Gemini.
 */
export function resolveDirectorProvider(serviceUrl?: string): DirectorProvider | null {
  const host = hostFromUrl(serviceUrl);
  if (!host) return null;
  const known = KNOWN_PROVIDERS.find((provider) => providerMatchesUrl(serviceUrl, provider));
  if (known) return { ...known, hosts: [...known.hosts] };
  let label = host;
  try {
    label = new URL(serviceUrl as string).hostname;
  } catch {}
  return {
    id: `custom:${host}`,
    label,
    chatUrl: serviceUrl as string,
    hosts: [host],
  };
}

/**
 * A provider that dropped the auth session redirects to a logout/landing URL
 * (Dola sends the tab to `/chat/?from_logout=1`). Sending a prompt there only
 * creates a guest chat that never answers, so the caller must stop at once.
 */
export function isProviderLoggedOutUrl(url: string): boolean {
  const value = String(url || "").trim();
  if (!value) return false;
  try {
    const parsed = new URL(value);
    if (/(^|[?&])(from_logout|logged_?out|logout)=/i.test(parsed.search)) return true;
    return /(^|\/)(logout|log-out|signout|sign-out)(\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Pick the tab that belongs to the selected account/profile AND the selected
 * provider. The active tab wins when several candidates match.
 */
export function rankDirectorTabCandidates(
  candidates: DirectorTabCandidate[],
  options: {
    accountId?: string;
    profileId?: string;
    provider: DirectorProvider;
    activeTabId?: string | null;
  }
): DirectorTabCandidate[] {
  return candidates
    .filter((candidate) => !candidate.destroyed)
    .filter((candidate) => {
      if (options.accountId && candidate.accountId === options.accountId) return true;
      if (options.profileId && candidate.profileId === options.profileId) return true;
      return false;
    })
    .filter((candidate) => providerMatchesUrl(candidate.url, options.provider))
    .sort((a, b) => {
      const aActive = a.active || a.id === options.activeTabId ? 1 : 0;
      const bActive = b.active || b.id === options.activeTabId ? 1 : 0;
      return bActive - aActive;
    });
}

/**
 * Pick the tab that belongs to the selected account/profile AND the selected
 * provider. The active tab is only a tie-breaker: callers must still verify
 * that the candidate is actually authenticated before using it, because the
 * active tab may already be a guest/logged-out surface.
 */
export function selectDirectorTab(
  candidates: DirectorTabCandidate[],
  options: {
    accountId?: string;
    profileId?: string;
    provider: DirectorProvider;
    activeTabId?: string | null;
  }
): DirectorTabCandidate | null {
  return rankDirectorTabCandidates(candidates, options)[0] || null;
}

export function listKnownDirectorProviders(): DirectorProvider[] {
  return KNOWN_PROVIDERS.map((provider) => ({ ...provider, hosts: [...provider.hosts] }));
}
