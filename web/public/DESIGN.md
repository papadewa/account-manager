# Public website — narrative redesign

Updated 2026-09-08. Applies to Home, Features, Pricing and Download only.

## Product truth

A GROUP collects multiple accounts registered on the same website. Each account has its own browser session; tabs within that account share its session. Never describe GROUP as intrinsically a project/client folder. Avoid implying that session separation bypasses website checks or eliminates all future sign-in requirements.

## Visual direction

Retain the recognizable dark and gold identity. Public surfaces use warm charcoal (#10120f), champagne actions (#e8c987), warm off-white reading/decision panels (#eee8d9), and restrained muted-green supporting surfaces. Use the existing local/system typography strategy. Headings are large, sentence case and balanced; body text stays readable, with generous line height. Secondary text must remain legible on each surface.

Vary composition throughout the long narrative: open editorial problem rows, large actual product imagery, an interactive example of website GROUPS, equal-size benefit cards, an explicit local/server privacy comparison, contrasting FREE/closing panels, and a personal developer note. Do not shorten away the owner's persuasion journey. Avoid inventing performance, security, compatibility, or testimonial claims.

The optional light theme uses ivory (#faf5eb), brown text (#332518), and readable deep-gold accents (#805a20), retaining champagne action buttons. Dark is the default. The header toggle remembers an explicit choice locally and only themes the four marketing pages. Quiet geometric kawung ornaments decorate the opening and closing areas; never overlay product screenshots with ornament or recolor their contents. Benefits use three equal columns on desktop, two on tablet, and one on mobile, with existing screenshot evidence below. The closing heading, description, and actions are centered. Pricing uses four equal cards at 1200px and above, two on medium screens, and one at 760px and below; shared grid rows align descriptions, prices, features, and actions without truncating copy.

## Home sequence

Hero → problems → website/account explanation → before/after → GROUP example and actual overview → capabilities → privacy → FREE → growth → price preview → product evidence → genuine testimonials when available → developer coffee note → FAQ → closing action.

The GroupExplorer is explicitly an illustrative layout. It creates no accounts, makes no network requests and stores no data. Use native buttons with pressed state and announce the changing description.

## Other pages

Features uses alternating explanatory rows. Pricing highlights Yearly using a warm light surface while preserving all product options, API-driven prices/limits, promo terms and configured purchase availability. Download gives the primary download action a clear light panel followed by device requirements.

## Interaction and boundaries

Mobile navigation, ID/EN switching, existing routes and sign-in remain available. Reduced motion disables animation and transitions. Content is visible without waiting for scroll animations. Buttons and links have keyboard focus treatment. The redesign class applies only to the four marketing routes, not the account portal or login page.

Download URLs and TokoTelegram purchase URLs remain unchanged. No production deployment, database, device state or root Data operation belongs to this redesign.

## Validation

Public production build passes. Public regression coverage totals 112 tests across six suites; all pass after updating old wording/order expectations to the new approved copy (the last 17-test pricing suite was rerun after its final expected-text correction). GroupExplorer switches examples in ID/EN with no network request. Browser checks covered desktop and 390px mobile layout, menu navigation, public prices, download/purchase links and console errors. An independent review produced initial mobile/semantic evidence but was interrupted by account usage limits; final verification was completed in the main task.
