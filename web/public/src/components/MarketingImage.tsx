type AssetBase = `/marketing/${string}` | `/screenshots/${string}` | `/brand/${string}`;
export type ImageVariant = { src: string; width: number; height: number; bytes: number };
export type ImageAsset = { width: number; height: number; avif: ImageVariant[]; webp: ImageVariant[] };
type Props = { mobileAsset?: ImageAsset; alt: string; critical?: boolean; sizes?: string } & (
  { asset: AssetBase; width: number; height: number } |
  { asset: ImageAsset; width?: never; height?: never }
);
const srcset = (variants: ImageVariant[]) => variants.map(image => `${image.src} ${image.width}w`).join(", ");

/** Generated manifest lists only real, non-upscaled files; mobile crops retain native UI. */
export function MarketingImage({ asset, mobileAsset, alt, width, height, critical = false, sizes = "(max-width: 640px) calc(100vw - 28px), (max-width: 1200px) calc(100vw - 40px), 1160px" }: Props) {
  const variants = (format: string) => [480, 768, 1280].map(size => `${asset}-${size}.${format} ${size}w`).join(", ");
  const real = typeof asset === "string" ? null : asset;
  const fallback = real?.webp[real.webp.length - 1];
  return <picture className={mobileAsset ? "marketing-picture has-mobile-crop" : "marketing-picture"}>
    {mobileAsset && <><source media="(max-width: 640px)" type="image/avif" srcSet={srcset(mobileAsset.avif)} sizes={sizes} width={mobileAsset.width} height={mobileAsset.height} /><source media="(max-width: 640px)" type="image/webp" srcSet={srcset(mobileAsset.webp)} sizes={sizes} width={mobileAsset.width} height={mobileAsset.height} /></>}
    <source type="image/avif" srcSet={real ? srcset(real.avif) : variants("avif")} sizes={sizes} width={real?.width ?? width} height={real?.height ?? height} />
    <img src={fallback?.src ?? `${asset}-768.webp`} srcSet={real ? srcset(real.webp) : variants("webp")} sizes={sizes} alt={alt} width={real?.width ?? width} height={real?.height ?? height} loading={critical ? "eager" : "lazy"} fetchPriority={critical ? "high" : "auto"} decoding="async" style={{ display: "block", maxWidth: "100%", height: "auto" }} />
  </picture>;
}
