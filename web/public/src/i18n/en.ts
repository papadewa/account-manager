import type { MarketingVisualId } from "../components/MarketingVisual";

export const homeContentEn = {
  hero: {
    eyebrow: "Multiple account management for Windows", heading: "Many accounts.", emphasis: "Less logging in and out.",
    description: "Personal, business, or client accounts on the same website? Collect them in a GROUP and open the account you need from one app.",
    support: "Each ACCOUNT has its own browser space and login session. Switch accounts and continue your work.",
    primaryCta: "Download Free", secondaryCta: "See How It Works", microcopy: "Start free • No sign-up • Windows",
  },
  problem: {
    eyebrow: "Sound familiar?", heading: "The work is not done. You have already switched accounts countless times.",
    description: "One account switch may seem trivial. Repeated throughout the day, these small tasks become part of the workload.",
    items: [
      { title: "Sign in again. Sign out again.", text: "You just opened a client account, then need to return to your personal account." },
      { title: "Which account is this?", text: "Before replying to a message or opening a page, you check the active account again." },
      { title: "Tabs get harder to find.", text: "Pages for the same job are scattered across many windows." },
      { title: "Tomorrow, start arranging again.", text: "Reopen the same sites one by one before work can begin." },
    ],
  },
  reframe: { eyebrow: "Start with how you organize accounts", heading: "One website. Several accounts. Separate sessions.", description: "A GROUP collects accounts registered on the same website. Each ACCOUNT inside it has its own browser session, so you can open the account you need without sharing a single login." },
  transformation: {
    eyebrow: "From switching around to staying organized", heading: "The same accounts. A different way to work.", beforeLabel: "BEFORE", afterLabel: "WITH ACCOUNT MANAGER",
    before: ["Repeatedly signing in and out", "Having to check the account identity", "Tabs scattered without context", "Rebuilding the workspace layout"],
    after: ["A separate login for each ACCOUNT", "Accounts from one website in a GROUP", "BROWSER TABS stay in the right ACCOUNT", "PRESETS save tab layouts"],
  },
  overview: { eyebrow: "Meet your new routine", heading: "Choose the website. Open the account. Get started.", description: "Create a GROUP for a website, add accounts registered there, then open BROWSER TABS in your selected ACCOUNT. Save a tab layout as a PRESET to open again." },
  capabilities: { eyebrow: "From everyday needs to useful features", heading: "Less preparation. Easier to pick up again." },
  free: {
    eyebrow: "FREE for real work", heading: "Not sure yet? Try it first.", description: "FREE is not a time-limited trial. Start with your daily needs, then decide when you need more room.",
    label: "FREE", cta: "Download Free", note: "No payment card. Available for Windows.",
    features: ["{groups} GROUPS", "{accounts} ACCOUNTS", "{presets} PRESET", "{tabsPerAccount} BROWSER TAB per ACCOUNT", "{devices} device"],
  },
  growth: { eyebrow: "When your needs grow", heading: "More accounts. The same familiar routine.", description: "Comfortable with FREE but need more capacity? PRO gives you more room for GROUPS, ACCOUNTS, BROWSER TABS, and PRESETS. Choose according to your needs.", steps: ["Start with FREE", "Try it in your daily routine", "Decide how much capacity you need", "Choose PRO when it fits"], cta: "Compare plans" },
  coffee: {
    eyebrow: "A note from the developer", heading: "For your work. For the next idea.",
    mainCopy: "If Account Manager helps your routine and you are outgrowing FREE, PRO could be your next step. To me, that support is also like a cup of coffee alongside the work of developing this app.",
    supportingCopy: "Keep using FREE while it fits your needs. Each plan shows its price, license term, and limits so you can choose comfortably.",
    microcopy: "A cup of coffee, room for the next idea.", ctaLabel: "Explore PRO plans", illustrationId: "DEVELOPER_COFFEE_NIGHT" as MarketingVisualId,
  },
  pricing: { eyebrow: "Options for your next step", heading: "PRO, when you need it.", from: "PRO Monthly starts at", cta: "See All Plans", note: "Choose Monthly, Yearly, or Lifetime to match how you work. Prices and device limits are listed on the plans page." },
  privacy: {
    eyebrow: "Know where your data lives", heading: "Local browser data. Clear server responsibilities.",
    localTitle: "ON YOUR DEVICE", local: ["Browser data and website sessions", "Session separation between ACCOUNTS", "Local workspace layout"],
    serverTitle: "ON THE ACCOUNT MANAGER SERVER", server: ["Portal account identity", "License status and usage rights", "Device registration and release"],
    note: "The app does not upload website passwords, website cookies, or browser page content to the Account Manager server. Sites you open still receive the data required for their login and services. Portal login uses a separate session.",
    support: "Device limits and status are decided by the server. Releasing a device does not transfer browser data to another device.",
  },
  proof: { eyebrow: "Take a closer look", heading: "Useful features you can check for yourself.", description: "Explore the features and their requirements, then try what is available in your plan.", items: ["Saved login sessions", "Separate ACCOUNT sessions", "Tab layouts in PRESETS", "Extension support", "Device controls", "Automatic updates"] },
  social: { heading: "User stories", description: "This section is enabled only after genuine user experiences are available for publication." },
  faq: { eyebrow: "Before you begin", heading: "Reasonable questions to ask." },
  final: { eyebrow: "Start with the website you open most", heading: "Your accounts are organized. Your work is next.", description: "Download FREE, collect your first accounts in a GROUP, and see whether this way of working fits your routine.", primaryCta: "Download Free", secondaryCta: "See PRO Pricing" },
  data: { loading: "Loading prices and plan limits…", unavailable: "Prices and plan limits could not be loaded. Try again or see the plans page.", retry: "Try again", unknown: "see the Pricing page", unlimited: "Unlimited" },
};

export const featuresContentEn = {
  page: { eyebrow: "Made for a routine with many accounts", heading: "From finding accounts to getting things done.", description: "Collect accounts from the same website in a GROUP. Open an ACCOUNT with its own session, manage BROWSER TABS, then save the layout as a PRESET.", ctaHeading: "Explore the features. Try them in your routine.", cta: "Download Free" },
  items: [
    { id: "organization", title: "One website, one collection of accounts", detail: "A GROUP collects several accounts registered on the same website. Open that website's GROUP, then choose the ACCOUNT you want to use." },
    { id: "sessions", title: "Sign in once, continue later", detail: "Each ACCOUNT session is stored on your device. A site may still ask you to sign in again when its session expires or a security check is required." },
    { id: "tabs", title: "Tabs belong to the right account", detail: "Open and manage BROWSER TABS in your selected ACCOUNT. Tabs in one ACCOUNT share its session; tab limits follow your plan." },
    { id: "presets", title: "Save your work layout", detail: "Save a collection of tabs as a PRESET. Reopen the layout without selecting sites one by one." },
    { id: "extensions", title: "Use the extensions you need", detail: "Manage extensions globally for supported browser environments. Compatibility depends on the extension; installation from the Chrome Web Store is not yet supported." },
    { id: "devices", title: "Change devices with your own controls", detail: "Manage and release devices through the Portal. A replacement device still follows server-verified license limits." },
  ],
  extra: [
    { id: "controls", title: "Browser controls are readily available", detail: "Navigation, search, and zoom help you work inside BROWSER TABS." },
    { id: "updates", title: "Keep up with app updates", detail: "The automatic update system helps you receive available stable releases." },
  ],
};

const proFeaturesEn = ["{groups} GROUPS", "{accounts} ACCOUNTS", "{presets} PRESETS", "{tabsPerAccount} BROWSER TABS per ACCOUNT", "{devices} devices"];
export const pricingContentEn = {
  page: { eyebrow: "Pricing & plans", headingFirstLine: "Start free.", headingSecondLine: "Add room when you need it.", subtitle: "Try FREE in your routine. Choose PRO when you need more accounts and tabs. Compare capacity, license terms, and prices in Indonesian Rupiah below.", loading: "Loading plans…" },
  founder: { title: "Introductory pricing for early users", message: "Available for the first 100 paid purchases in total, not per plan. Enter code AMHEMAT99 at checkout.", priceLabel: "Price", standardReference: "Standard price after Founder: {price}" },
  labels: { standardPrice: "Standard Price", unavailableCta: "Purchase not yet available", unlimited: "Unlimited", periods: { MONTHLY: "per month", YEARLY: "per year", LIFETIME: "one-time payment · no recurring subscription", FREE: "free" }, savings: "Save {percent}% compared with 12 months of Monthly" },
  products: {
    FREE: { eyebrow: "Start", badge: null, title: "FREE", description: "For getting work done. Not a time-limited trial.", features: ["{groups} GROUPS", "{accounts} ACCOUNTS", "{presets} PRESET", "{tabsPerAccount} BROWSER TAB per ACCOUNT", "{devices} device"], ctaLabel: "Download Free", footnotes: [] },
    PRO_MONTHLY: { eyebrow: "Flexible", badge: null, title: "PRO Monthly", description: "Start with PRO on a monthly term that fits your current work needs.", features: [...proFeaturesEn], ctaLabel: "Buy on TokoTelegram", footnotes: [] },
    PRO_YEARLY: { eyebrow: "For your routine", badge: "Yearly option", title: "PRO Yearly", description: "For multiple account needs that are part of your work throughout the year.", features: [...proFeaturesEn], ctaLabel: "Buy on TokoTelegram", footnotes: [] },
    PRO_LIFETIME: { eyebrow: "One-time payment option", badge: null, title: "PRO Lifetime", description: "Pay once. No recurring subscription.", features: [...proFeaturesEn], ctaLabel: "Buy on TokoTelegram", footnotes: [] },
  },
  postPurchase: { heading: "From purchase to activation.", receiveKey: "Receive your license key from TokoTelegram.", signIn: "Sign in to the Account Manager Portal.", claimKey: "Claim your license key.", desktopStart: "Open the Desktop app and sign in to start the license on an allowed device.", footnote: "The license term starts after the first successful Desktop activation, not when claimed in the Portal. Payment and coupons are managed by TokoTelegram; Account Manager does not verify payment status. Keep your license key safe." },
};

export const faqContentEn = [
  { question: "Is Account Manager free?", answer: "Yes. FREE is a plan you can use for work, not a time-limited trial. See the latest prices and usage limits in the FREE section or on the Pricing page." },
  { question: "What is the difference between FREE and PRO?", answer: "FREE provides room for initial needs. PRO adds capacity for GROUPS, ACCOUNTS, PRESETS, and BROWSER TABS as your workflow grows. Device limits still apply; compare the details on the Pricing page." },
  { question: "Is my browser data stored on the server?", answer: "Browser data and website sessions are stored locally on your device. The Account Manager server manages Portal identity, licenses, devices, and usage-right validation—not browser-content synchronization between devices." },
  { question: "Are my passwords or cookies sent to the server?", answer: "The app does not upload website passwords, website cookies, or browser page content to the Account Manager server. Websites you visit still receive the login data and cookies their services require. The Account Manager Portal has its own login session." },
  { question: "What happens if I replace a device?", answer: "Release the old device through the Portal if needed, then sign in to the Desktop app on the replacement device. The server checks license status and available slots. Releasing a device does not automatically transfer browser data; prepare your local data separately." },
  { question: "How many devices does public PRO support?", answer: "Public PRO supports {proDevices} active devices under the current plan configuration. Special licenses may have different limits; see your license limit in the Portal.", unavailableAnswer: "The plan device limit could not be loaded. See the Pricing page for the public PRO limit, or the Portal for your license limit." },
  { question: "What does Lifetime mean?", answer: "A PRO Lifetime license is paid once, with no recurring subscription and no time-based expiration date. Device limits and license terms still apply. It is not a promise of unlimited service, support, or every future product." },
  { question: "Can I use extensions?", answer: "Account Manager supports global extension management in supported environments. Not all extensions are compatible, and direct installation from the Chrome Web Store is not yet supported." },
  { question: "What happens when PRO expires?", answer: "When a PRO subscription expires, usage rights return to FREE limits after verification. Expiration does not automatically delete local workspace data. Using or adding resources remains subject to the active plan limits." },
  { question: "How do I activate a license after purchasing?", answer: "Receive the key from TokoTelegram, sign in to the Portal, then claim the license key. After that, sign in to the Desktop app with the same Portal account. The license term starts after the first successful Desktop activation, not when claimed in the Portal. Payment is managed by TokoTelegram." },
  { question: "Can every website be opened?", answer: "Compatibility with every website is not guaranteed. Login, passkeys, security checks, and browser support follow each site's policies. Use Account Manager in accordance with the terms of the websites you access." },
  { question: "How are account sessions separated?", answer: "Each ACCOUNT has its own local browser-session storage. BROWSER TABS in the same ACCOUNT use that session, while other ACCOUNTS remain separate. This separation does not conceal your identity from websites or bypass their rules." },
];

export const downloadContentEn = { direct: { title: "Download Account Manager", message: "Portable app for Windows x64. Start with the FREE plan.", cta: "Download for Windows" }, page: { meta: "Download Account Manager for Windows x64, check system requirements, and start with FREE.", eyebrow: "Your next routine starts here", heading: "Your accounts. Ready on Windows.", description: "Download the stable release and start with FREE. Create a GROUP for a website, add your accounts, and try it in your daily routine.", loading: "Checking the latest release…", preparation: "Before you download", requirementsHeading: "Make room for your accounts.", requirementsDescription: "Check your Windows version and available storage. Recommended specifications provide more room for working with multiple accounts and tabs." } };

export const systemRequirementsEn = {
  minimum: { title: "Minimum specifications", items: ["Windows 10 64-bit or later", "Intel Core i3 / AMD Ryzen 3 or equivalent", "4 GB RAM", "500 MB free storage", "A stable internet connection for login, license verification, and updates"] },
  recommended: { title: "Recommended specifications", items: ["Windows 11 64-bit", "Intel Core i5 / AMD Ryzen 5 or equivalent", "8 GB RAM or more", "SSD with at least 1 GB free storage", "A stable internet connection"] },
};

export const visualContentEn = {
  real: {
    PRODUCT_HERO: { alt: "Account Manager dashboard with a sidebar, GROUP and ACCOUNT cards, and Open Session.", caption: "The real app. Accounts from the same website collected in a GROUP." },
    MAIN_PRODUCT_OVERVIEW: { alt: "The real Account Manager interface: GROUP and Preset Tab sidebar, GROUP cards, and account Quick Launch.", caption: "From a website's GROUP to the account you need, find it all here." },
    PRESET_DEMO: { alt: "A saved preset referencing a Google Flow account with an Open All Tabs (7) button.", caption: "Save a tab layout once, then open it again with a PRESET." },
    EXTENSION_DEMO: { alt: "The global Manage Extensions dialog with Install Unpacked Extension and an empty list.", caption: "The real dialog before installing an extension. Extension management requires PRO; compatibility depends on the manifest and API." },
    DEVELOPER_COFFEE_NIGHT: { alt: "An illustration of a developer, laptop, coffee, and a snack while working at night.", caption: "Behind the scenes, the next idea takes shape." },
  },
  beforeAlt: "An illustration of overlapping login windows before the workflow is organized.", afterAlt: "A real Account Manager UI crop with organized GROUPS and account Quick Launch.", enlarge: "View larger screenshot (opens in a new tab)", caption: "Account Manager workflow illustration", heroAlt: "An example of GROUP, ACCOUNT, BROWSER TAB, and PRESET structure in one workspace.", overviewAlt: "A GROUP-to-ACCOUNT-to-BROWSER-TAB workflow, supported by PRESETS and extensions.",
  coffee: { alt: "Symbols of a developer, laptop, coffee, and a snack under a night moon.", caption: "Behind the scenes, the next idea takes shape.", label: "Coffee & the next idea" },
  workspace: "Account Manager", groupLabel: "GROUP", groups: ["Website A", "Website B", "Website C"], accountLabel: "ACCOUNT", accounts: ["Main studio", "Second studio", "Research account"], tabLabel: "BROWSER TAB", tabs: ["Email", "Content", "Analytics"], presetLabel: "PRESET", preset: "Daily work layout", extensionLabel: "Extensions", extension: "Browser support tools", activeAccount: "Main studio", context: "The account context stays clear.", session: "A separate session for each ACCOUNT", annotations: ["GROUP · accounts from one website", "ACCOUNT · its own login session", "BROWSER TAB · pages within an account", "PRESET · saved tab layout", "Extensions · support tools"],
};

export const commonContentEn = {
  nav: { home: "Home", features: "Features", pricing: "Pricing", download: "Download", login: "Login", account: "My Account", openMenu: "Open menu", closeMenu: "Close menu", mainLabel: "Main navigation", footerLabel: "Footer navigation", brandHome: "Account Manager — Home" },
  footer: { description: "Manage multiple accounts in a desktop workspace that stays organized and isolated.", copyright: "© 2026 Account Manager. Workspace data stays on your device." },
  state: { errorTitle: "Something went wrong", retry: "Try again", loading: "Loading…", requestFailed: "The data could not be loaded." },
  release: { stable: "Stable", version: "Version", size: "Size", platform: "Platform", copyChecksum: "Copy checksum", download: "Download", unavailable: "Download is currently unavailable." },
  notFound: { meta: "The page you are looking for could not be found.", heading: "Page not found.", description: "The address may have changed or the page may no longer be available.", cta: "Back to Home" },
  login: { meta: "Sign in to the Account Manager Portal to manage licenses, devices, and downloads.", portal: "Account portal", welcome: "Welcome back.", description: "Sign in to manage licenses, devices, and downloads. Your browser workspace stays in the Desktop app.", continue: "Continue with Google", security: "Login uses an HttpOnly cookie and CSRF protection. This page does not store tokens.", already: "You are already signed in", openAccount: "Open My Account", errors: { authentication_failed: "Sign-in was unsuccessful. Please try again.", oauth_state_required: "The sign-in session is incomplete. Please restart the sign-in process.", oauth_state_mismatch: "This sign-in request is no longer valid. Please try again.", oauth_state_expired: "This sign-in request has expired. Please try again.", oauth_state_used: "This sign-in request has already been used. Please start again.", oauth_state_invalid: "This sign-in request is invalid. Please try again.", google_web_auth_failed: "Google could not complete sign-in. Please try again.", account_suspended: "This account is suspended.", user_suspended: "This account is suspended.", web_oauth_not_configured: "Google sign-in is currently unavailable." } },
};
