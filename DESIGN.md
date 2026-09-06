---
name: Account Manager — Obsidian Gold Interface
description: A calm, premium interface system for a local-first account workspace.
colors:
  obsidian-base: "#090806"
  obsidian-surface: "#0f0d0a"
  obsidian-raised: "#16130f"
  obsidian-warm: "#1d1913"
  champagne: "#d6b36a"
  champagne-bright: "#f0d89c"
  champagne-deep: "#8d6b32"
  utility-gold: "#e6b85c"
  utility-gold-bright: "#f3d18a"
  warm-white: "#f4efe5"
  warm-muted: "#aaa399"
  warm-border: "rgba(218, 190, 132, .14)"
  premium-border: "rgba(224, 190, 118, .42)"
  danger: "#ef7777"
  success: "#66c59b"
typography:
  display:
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "clamp(3.4rem, 7vw, 5.8rem)"
    fontWeight: 700
    lineHeight: 0.98
    letterSpacing: "-.035em"
  headline:
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "clamp(2rem, 3.5vw, 3.1rem)"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-.035em"
  title:
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "1.18rem"
    fontWeight: 700
    lineHeight: 1.4
  body:
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.7
  label:
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: ".75rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: ".13em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace"
    fontSize: ".72rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: ".05em"
rounded:
  badge: "5px"
  sm: "8px"
  md: "10px"
  control: "12px"
  card: "14px"
  panel: "16px"
  media: "18px"
  feature: "20px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "22px"
  2xl: "28px"
  3xl: "40px"
  section-mobile: "68px"
  section-desktop: "104px"
components:
  button-primary:
    backgroundColor: "{colors.champagne}"
    textColor: "#171107"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 22px"
    height: "48px"
  button-secondary:
    backgroundColor: "{colors.obsidian-raised}"
    textColor: "{colors.warm-white}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 22px"
    height: "48px"
  feature-card:
    backgroundColor: "{colors.obsidian-raised}"
    textColor: "{colors.warm-white}"
    rounded: "{rounded.card}"
    padding: "28px"
  pricing-card:
    backgroundColor: "{colors.obsidian-raised}"
    textColor: "{colors.warm-white}"
    rounded: "15px"
    padding: "36px"
  field:
    backgroundColor: "{colors.obsidian-surface}"
    textColor: "{colors.warm-white}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "12px 14px"
  premium-badge:
    backgroundColor: "{colors.champagne}"
    textColor: "#171107"
    typography: "{typography.label}"
    rounded: "{rounded.badge}"
    padding: "5px 12px"
---

# Design System: Account Manager — Obsidian Gold Interface

## Overview

**Creative North Star: "Obsidian Gold Interface"**

Account Manager presents a dark, warm architectural environment: quiet obsidian planes, fine champagne seams, and carefully placed highlights make the product feel premium without becoming theatrical. The system is spacious and technically exact, using hierarchy, alignment, product evidence, and controlled contrast to create sophistication rather than decorative abundance.

The visual language is creator- and productivity-focused. Real interface captures and product-native diagrams show the operating mechanism, while the recurring golden connection line makes relationships visible across groups, accounts, sessions, devices, and releases. Motion is calm precision: short state transitions plus two slow ambient movements, both removed when reduced motion is requested.

**Key Characteristics:**

- Warm near-black surfaces arranged as deliberate architectural layers.
- Champagne gold reserved for hierarchy, active state, connection, premium state, important actions, and important numbers.
- Generous negative space, balanced headlines, and compact uppercase labels.
- Real product evidence framed as the hero rather than generic lifestyle imagery.
- Fine borders, restrained glow, and a recurring golden connection motif.
- Dependency-free system typography for fast, private delivery.

## Colors

The palette moves from warm obsidian through restrained champagne, with creamy text and softly desaturated supporting copy.

### Primary

- **Champagne Gold** (`champagne`): The principal premium accent for connection lines, selected states, important icons, and decisive actions.
- **Bright Champagne** (`champagne-bright`): A high-contrast highlight for emphasized words, focus rings, active FAQ states, and elevated labels.
- **Deep Champagne** (`champagne-deep`): The shadowed end of gold gradients and connection rules; it gives gold structure without adding saturation.

### Secondary

- **Utility Gold** (`utility-gold`): The inherited functional accent used by icons, controls, focus states, and product mock details.
- **Utility Gold Bright** (`utility-gold-bright`): The inherited functional highlight used for active navigation, compact links, and supporting emphasis.

### Neutral

- **Obsidian Base** (`obsidian-base`): The page foundation and footer-backed negative space.
- **Obsidian Surface** (`obsidian-surface`): The low surface for media frames, device diagrams, fields, and dark secondary controls.
- **Obsidian Raised** (`obsidian-raised`): The primary card plane and the upper end of most surface gradients.
- **Obsidian Warm** (`obsidian-warm`): A warmer elevated neutral for special panels and illustrated scenes.
- **Warm White** (`warm-white`): Primary text and high-importance numbers.
- **Warm Muted** (`warm-muted`): Supporting copy, metadata, and de-emphasized labels.
- **Warm Border** (`warm-border`): The default one-pixel architectural separator on cards, media, lists, and diagrams.
- **Premium Border** (`premium-border`): A stronger seam reserved for hero evidence, featured pricing, signature diagrams, and conversion panels.

### Tertiary

- **Danger** (`danger`): Error states and destructive feedback only.
- **Success** (`success`): Successful status and confirmation feedback only.

### Named Rules

**The Rarity of Gold Rule.** Gold communicates hierarchy, active state, premium state, connection, important actions, selected pricing, and important numbers; its restraint is what makes it meaningful.

**The Warm Black Rule.** Build depth from the four obsidian planes before introducing any new neutral or translucent fill.

## Typography

**Display Font:** system UI (`system-ui`, `-apple-system`, `"Segoe UI"`, sans-serif)
**Body Font:** system UI (`system-ui`, `-apple-system`, `"Segoe UI"`, sans-serif)
**Label/Mono Font:** platform monospace (`ui-monospace`, `SFMono-Regular`, `Consolas`, monospace)

**Character:** A single dependency-free system family keeps the public experience immediate, private, and professionally neutral. Personality comes from tight display tracking, compact uppercase labels, tabular numbers, and generous scale contrast rather than a decorative typeface.

### Hierarchy

- **Display** (700, `clamp(3.4rem, 7vw, 5.8rem)`, 0.98): Public-page heroes and the strongest product proposition; use balanced wrapping and tight tracking.
- **Headline** (700, `clamp(2rem, 3.5vw, 3.1rem)`, 1.15): Narrative section headings and conversion statements.
- **Title** (700, `1.18rem`, 1.4): Card titles, capability names, and compact feature headings.
- **Body** (400, `1rem`, 1.7): Explanatory copy, with key narrative paragraphs held near 650–700px for calm reading.
- **Label** (700, `.75rem`, `.13em` letter spacing, uppercase): Eyebrows and compact category markers.
- **Mono** (600, `.72rem`, tabular numerals): Feature indices, checksums, release metadata, and technical identifiers.

### Named Rules

**The Native Precision Rule.** Keep the shipped system stack; a distinctive self-hosted display face may be explored later, but it is not part of the current implementation.

**The Contrast by Scale Rule.** Create drama through size, spacing, weight, and tracking—not by introducing multiple font families.

## Layout

The public system uses a centered content container capped at 1220px. Desktop gutters are 48px, contract to 40px around tablet layouts, 28px at 768px and below, and 22px on very narrow screens. Narrative sections typically use 104px vertical padding on desktop and 68px on mobile; page heroes begin with 126px top space and contract to 82px on mobile.

The home hero is a product-stage split: copy and real workspace evidence occupy roughly equal columns with a 52px gap. Feature and pricing surfaces use 12-column editorial grids, allowing asymmetric 7/5 spans; supporting content uses two-, three-, or four-column grids only while there is enough room to preserve the spacious rhythm.

At 1024px the hero stacks and the product proof centers. Supporting marketing grids respond at 980px and 640px. At 768px the feature and pricing grids become single-column, connection ornaments that compete with content disappear, and section padding tightens. At 390px controls stretch to available width and gutters reduce again. Responsive changes preserve hierarchy and product evidence instead of merely shrinking the desktop composition.

**The Evidence First Rule.** Product screenshots and product-native diagrams receive meaningful width and breathing room; copy supports the mechanism rather than crowding it.

## Elevation & Depth

Depth is a hybrid of tonal layering, one-pixel warm borders, subtle inset highlights, and restrained ambient shadows. Cards remain architecturally grounded; stronger shadows are reserved for product evidence, featured pricing, download/release surfaces, and conversion panels. Backdrop blur belongs only to the sticky public header, not to every surface.

### Shadow Vocabulary

- **Low Ambient** (`0 12px 34px rgba(0, 0, 0, .28)`): Repeated cards, supporting diagrams, and lower-priority panels.
- **High Ambient** (`0 26px 80px rgba(0, 0, 0, .48)`): Hero evidence, signature media, release surfaces, and major calls to action.
- **Inset Edge** (`inset 0 1px rgba(255, 255, 255, .035)`): A fine top highlight paired with low ambient depth on raised obsidian panels.
- **Header Veil** (`0 9px 30px rgba(0, 0, 0, .18)`): The sticky navigation's quiet separation from the page.

### Named Rules

**The Border Before Shadow Rule.** Establish a surface with tone and a one-pixel warm seam first; elevate it further only when hierarchy or interaction requires it.

**The Contained Glow Rule.** Gold glow stays faint and local to connection nodes, product evidence, and important actions—never as an ambient neon field.

## Shapes

The form language is gently architectural. Controls use 10–12px curves, cards cluster around 14–16px, and major feature panels reach 18–20px. Premium badges sharpen to 5px, while pills are restricted to status chips. Fine one-pixel borders and uncluttered silhouettes keep the rounded forms professional rather than soft or playful.

Circles are exceptional: they describe orbital release movement, avatars, or subtle background geometry. The golden connection motif uses tiny rotated squares as diamond nodes on a one-pixel gradient line, pairing technical topology with jewelry-like restraint. Product images clip cleanly inside 12–16px frames and do not float uncontained.

**The Purposeful Curve Rule.** Match radius to scale: smaller controls, medium cards, larger feature panels; do not apply pill shapes indiscriminately.

## Components

### Buttons

Buttons feel tactile and confident without becoming loud.

- **Shape:** Gently curved control (12px radius), 48px minimum height, 22px horizontal padding.
- **Primary:** Dark text over a vertical champagne gradient, with a fine bright border, shallow inset highlight, and restrained gold-shadow stack.
- **Hover / Focus:** Lift 2px with a slightly brighter gradient and translated icon; focus uses a 2px Bright Champagne outline with 4px offset. Active returns to the baseline with a subtle `.985` scale.
- **Secondary:** Warm light text over a low obsidian gradient with a quieter border and shadow; hover warms the surface and strengthens the seam.
- **Disabled:** Muted warm-gray text on a flat dark surface with no shadow and no lift.

### Chips

- **Style:** Compact premium badges use Champagne Gold, near-black text, 5px corners, and 5px by 12px padding. Semantic status chips use the 999px pill only where status must scan instantly.
- **State:** Selected or premium meaning may use gold; ordinary metadata stays neutral so badges remain rare.

### Cards / Containers

Cards are refined, restrained planes rather than floating glass tiles.

- **Corner Style:** 14px for repeated feature cards; 15–16px for pricing and release panels; up to 20px for large conversion sections.
- **Background:** A warm gradient from Obsidian Raised to Obsidian Surface, with occasional radial gold warmth only for featured content.
- **Shadow Strategy:** Low Ambient for repeated cards and High Ambient for major evidence or premium emphasis.
- **Border:** One-pixel Warm Border by default; Premium Border only for selected or signature surfaces.
- **Internal Padding:** Usually 26–30px for repeated cards, 36px for pricing cards, and 40px or more for major panels.
- **Hover:** A precise 3–4px lift, slightly stronger warm border, and controlled shadow increase.

### Inputs / Fields

- **Style:** Obsidian Surface fill, one-pixel neutral border, 8px radius, and 12px by 14px padding; technical keys use the monospace role and uppercase transformation.
- **Focus:** Remove the default field outline only when replacing it with a Gold border; the global visible focus ring remains the default for other controls.
- **Error / Disabled:** Error feedback uses the established Danger family; disabled controls flatten, mute, and remove elevation.

### Navigation

The sticky header is a single controlled glass exception: a nearly opaque Obsidian Base veil with 18px backdrop blur, a Warm Border, and a centered 1220px navigation row. Links use muted warm text at rest; hover and active states brighten the label and reveal a one-pixel Champagne underline that grows from the left. At 768px the links move into a solid Obsidian Surface menu panel and remain fully keyboard accessible.

### Product Evidence Frame

Real product screenshots sit inside a 12–16px clipped obsidian frame with a warm border and Low or High Ambient shadow. AVIF and WebP sources provide responsive evidence; captions and an explicit enlarge link make the image useful, not ornamental. Hero evidence may use a subtle perspective angle and slow float on desktop, but returns to a stable flat frame on mobile and reduced-motion settings.

### Golden Connection

A 180px by 46px signature motif connects four 9px diamond nodes with a thin Deep-to-Bright Champagne gradient. Use it as a quiet structural cue near page heroes and the footer, or adapt the same grammar inside product-native feature and download diagrams. It is never interactive and never competes with primary content.

## Do's and Don'ts

### Do:

- **Do** use gold sparingly for hierarchy, active state, premium state, connection, important actions, selected pricing, and important numbers.
- **Do** use real product captures and product-native diagrams to explain the workspace mechanism.
- **Do** build depth from warm obsidian tone, one-pixel borders, and restrained shadows.
- **Do** preserve generous negative space, balanced headline wrapping, and readable supporting copy.
- **Do** keep focus visible and disable ambient and transition motion under `prefers-reduced-motion`.
- **Do** retain the dependency-free system font stack for the current public implementation.

### Don't:

- **Don't** turn the interface into cyberpunk, gaming, crypto, or neon-heavy visual language.
- **Don't** use excessive glass, glow, particles, or translucent cards as a default material.
- **Don't** make the system overly futuristic, noisy, or animation-heavy.
- **Don't** use generic lifestyle imagery when real product evidence can carry the story.
- **Don't** spread gold across large portions of a screen; its rarity is part of the hierarchy.
- **Don't** invent claims, testimonials, customer logos, or product capabilities to fill a visual composition.
