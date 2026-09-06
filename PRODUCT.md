# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Creators and productivity-focused professionals who manage multiple online accounts, browser sessions, groups, presets, and authorized devices from one workspace.

## Product Purpose

Account Manager provides a local-first desktop workspace for organizing isolated browser profiles and a public website and account portal for product discovery, licensing, devices, and release downloads.

## Positioning

The product organizes the real operating hierarchy GROUP → ACCOUNT → isolated persistent browser session while keeping workspace data local and using the online platform only for account, license, device, and release authority.

## Operating Context

Users evaluate the product on the public Home, Features, Pricing, and Download pages, purchase externally through the configured sales channel, claim licenses through the account portal, and work primarily in the desktop application.

## Capabilities and Constraints

- Public navigation, routes, content, pricing, Founder rules, CTA destinations, and download availability are authoritative and must remain unchanged by visual work.
- Pricing and release availability come from server APIs rather than presentation copy.
- Desktop, Admin, Backend, licensing, device, commerce, authentication, and updater behavior are outside the public visual-refresh boundary.
- The repository boundaries are `desktop/`, `web/admin/`, `web/public/`, `web/server/`, `shared/`, and `tests/`.

## Brand Commitments

- Product name: Account Manager.
- Preserve the established Dark Luxury identity.
- The confirmed public-site visual direction is “Obsidian Gold Interface”: premium, calm, sophisticated, modern, spacious, technically polished, and restrained.
- Gold communicates hierarchy, active state, premium state, important actions, selected pricing, connection, and important numbers; it must not dominate the interface.

## Evidence on Hand

- Authoritative public copy lives under `web/public/src/content/`.
- Existing product and workflow visuals live under `web/public/public/` and `web/public/asset-sources/phase13e2/`.
- Existing automated tests verify public content, pricing, routing, authentication, release behavior, and production security boundaries.
- No new testimonials, performance claims, customer logos, or fabricated capabilities may be introduced.

## Product Principles

- Product truth and business authority remain separate from presentation.
- Show the product mechanism instead of relying on generic lifestyle imagery.
- Preserve local-first privacy and isolated browser-workspace semantics.
- Make commercial and release states honest, legible, and non-deceptive.
- Prefer lightweight, accessible, responsive implementation over decorative excess.

## Accessibility & Inclusion

The public website must retain semantic structure, readable contrast, keyboard focus visibility, understandable states without hover, responsive layouts, and full support for `prefers-reduced-motion`.
