import assets from "./marketingAssets.generated.json";

/** Asset selection/layout only. Copy lives in visualContent; commerce never lives here. */
export const marketingVisuals = {
  PRODUCT_HERO: { asset: assets.overview, mobileAsset: assets.overviewDetail },
  MAIN_PRODUCT_OVERVIEW: { asset: assets.overview, mobileAsset: assets.overviewDetail },
  DEVELOPER_COFFEE_NIGHT: { asset: assets.coffee },
  PRESET_DEMO: { asset: assets.preset },
  EXTENSION_DEMO: { asset: assets.extension },
};
export const workflowAssets = { before: assets.before, after: assets.overviewDetail };
