# Phase 13E.2 — preserved master sources (not served)

Originals moved intact from `web/public/public/` on 2026-09-04. No original was
deleted or overwritten. Restore from this folder if a composition needs rework;
do not put these raw files back into the served public directory.

Accepted sources: `MAIN_PRODUCT_OVERVIEW.PNG`, `PRESET_DEMO.PNG`,
`EXTENSION_DEMO.PNG` (real, supplied product screenshots). Screenshot evidence
was compared read-only against Desktop source; no live Desktop state was changed.
The Extension screenshot predates the current PRO badge; public HTML explains
that extension management requires PRO. It does not claim a successful install.

`PRODUCT_HERO.png`: preserved composition, not published. Fine UI lettering is
retouched/soft; Hero instead uses the clean Overview screenshot without redrawing.

`WORKFLOW_BEFORE_AFTER.png`: only its illustrative login-window crop is used.
Its right-side "Preset" callout incorrectly points at account/Open Session UI.
That entire right side is replaced by a crop of the real Overview, assembled in
HTML. Main headings, comparison lists and product explanation remain HTML.
The selected left crop also excludes account/email notes and bottom slogans.

`Presets Extension visuals.png`: rejected as product proof. It invents UI,
example extensions, toggles and encryption/sync claims unlike the real supplied UI.

`DEVELOPER_COFFEE_NIGHT.png`: original supplied illustration, preserved intact.
`coffee-clean.png`: text-free derivative from one built-in image edit. It removes
the speech bubble and lettering from notes/signs, preserving the developer,
laptop, coffee, snacks, lamp and night setting. Minor edit drift: the laptop's
small gold sticker was also removed. This is illustration, not a product screenshot
or a photograph/testimonial of the developer. No actual product UI was generated.

Exact edit prompt:

> Use case: precise-object-edit. Asset type: text-free decorative website illustration,
> not product UI. Input images: Image 1 is the edit target. Primary request: Remove
> the entire large glowing speech bubble on the left, including its outline, tail,
> heart badge, emoji, and all contents. Fill its former area with the existing dark
> cozy room background naturally. Remove all baked-in lettering everywhere else:
> the upper-left hanging note, laptop's INDIE DEV sticker text, small illuminated
> desk sign, foreground thank-you note, notebook writing, and code-bracket decoration.
> Notes and signs may remain blank. Constraints: Change only the speech bubble and
> lettering removal areas. Preserve the same cute developer with round glasses,
> face, hair, expression, black hoodie, pose, laptop, smiling coffee mug, cookies
> and snacks, plants, nighttime window with crescent moon, warm desk lamp, desk,
> and existing overall composition, framing, identity, illustrated style,
> purple/night colors and cozy lighting. Preserve non-text decorative laptop
> stickers. No new props, no new typography, no letters, no words, no product
> interface, no added capabilities. Return one clean image.

Optimization is deterministic, offline Pillow resize/crop/encode, separate from
image generation. Run `python web/public/scripts/optimize-marketing.py` from the
repository root with Pillow supporting AVIF/WebP. No npm dependency was added.
Crop bounds, source checksums, final filenames, dimensions and byte counts live
in `web/public/src/content/marketingAssets.generated.json`.

Files use content hashes. The optimizer never deletes previous derivatives;
if source inputs change, review and retire obsolete derivatives separately.
Never hand-edit generated metadata or copy prices into it.
