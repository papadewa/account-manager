"""Offline derivative generation only; Pillow is not a website dependency.

Run from any directory with Python + Pillow (AVIF and WebP support).
Never redraw, inpaint or recolor product UI. Crop boxes are source pixel bounds.
"""
from pathlib import Path
from hashlib import sha256
import json
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "asset-sources" / "phase13e2"
# key: source, crop (left/top/right/bottom), useful output widths, destination
JOBS = {
    "overview": ("MAIN_PRODUCT_OVERVIEW.PNG", None, [480, 768, 1280], "screenshots"),
    "overviewDetail": ("MAIN_PRODUCT_OVERVIEW.PNG", (0, 90, 840, 940), [480, 840], "screenshots"),
    "before": ("WORKFLOW_BEFORE_AFTER.png", (0, 110, 690, 440), [480, 690], "marketing"),
    "preset": ("PRESET_DEMO.PNG", (27, 115, 508, 473), [481], "screenshots"),
    "extension": ("EXTENSION_DEMO.PNG", None, [480, 785], "screenshots"),
    "coffee": ("coffee-clean.png", None, [480, 768], "marketing"),
}

manifest = {}
for key, (filename, crop, widths, folder) in JOBS.items():
    source = SOURCES / filename
    with Image.open(source) as original:
        pixels = original.convert("RGB")
    if crop:
        assert 0 <= crop[0] < crop[2] <= pixels.width
        assert 0 <= crop[1] < crop[3] <= pixels.height
        pixels = pixels.crop(crop)
    entry = {"source": f"asset-sources/phase13e2/{filename}",
             "sourceSha256": sha256(source.read_bytes()).hexdigest(),
             "crop": crop, "width": pixels.width, "height": pixels.height,
             "avif": [], "webp": []}
    destination = ROOT / "public" / folder
    destination.mkdir(parents=True, exist_ok=True)
    for width in widths:
        assert width <= pixels.width, "Do not upscale screenshots"
        height = round(pixels.height * width / pixels.width)
        resized = pixels.resize((width, height), Image.Resampling.LANCZOS)
        for format in ("avif", "webp"):
            # Product text gets higher quality / 4:4:4 AVIF chroma sampling.
            quality = (82 if format == "avif" else 88) if folder == "screenshots" else (65 if format == "avif" else 80)
            from io import BytesIO
            buffer = BytesIO()
            options = {"quality": quality}
            if format == "avif":
                options.update({"speed": 6, "subsampling": "4:4:4"})
            else:
                options["method"] = 6
            resized.save(buffer, format=format.upper(), **options)
            data = buffer.getvalue()
            name = f"{key}-{width}-{sha256(data).hexdigest()[:12]}.{format}"
            output = destination / name
            if not output.exists():
                output.write_bytes(data)
            entry[format].append({"src": f"/{folder}/{name}", "width": width, "height": height, "bytes": len(data)})
    manifest[key] = entry

# Generated mechanical manifest: no copy, pricing or runtime business data.
(ROOT / "src" / "content" / "marketingAssets.generated.json").write_text(
    json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(json.dumps({key: {format: [v['bytes'] for v in value[format]] for format in ('avif', 'webp')} for key, value in manifest.items()}, indent=2))
