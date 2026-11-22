import { STYLE_THUMBNAILS } from "./assets/styles";

export interface VisualStylePreset {
  value: string;
  label: string;
  category: string;
  description: string;
  gradient: string;
  thumbnail?: string;
}

export const VISUAL_STYLE_PRESETS: VisualStylePreset[] = [
  { value: "", label: "Tanpa gaya", category: "Dasar", description: "Prompt asli tanpa modifikasi gaya.", gradient: "from-slate-700 to-slate-900", thumbnail: STYLE_THUMBNAILS.none },
  { value: "Cinematic realistic, natural lighting, detailed textures, subtle film grain", label: "Cinematic Realistic", category: "Film", description: "Realistis sinematik, pencahayaan alami, tekstur detail.", gradient: "from-amber-700 to-stone-900", thumbnail: STYLE_THUMBNAILS.cinematic_realistic },
  { value: "3D animated storybook, soft lighting, whimsical, consistent character design", label: "3D Storybook", category: "Animasi", description: "Cerita 3D lembut, whimsical, karakter konsisten.", gradient: "from-sky-500 to-indigo-700", thumbnail: STYLE_THUMBNAILS.storybook_3d },
  { value: "Studio Ghibli inspired watercolor, hand-painted backgrounds, warm light", label: "Ghibli Watercolor", category: "Animasi", description: "Watercolor hand-painted, latar hangat ala Ghibli.", gradient: "from-emerald-400 to-teal-700", thumbnail: STYLE_THUMBNAILS.ghibli_watercolor },
  { value: "Anime style, clean lines, vibrant colors, expressive characters", label: "Anime", category: "Animasi", description: "Garis bersih, warna vibrant, karakter ekspresif.", gradient: "from-pink-500 to-purple-700", thumbnail: STYLE_THUMBNAILS.anime },
  { value: "Claymation, handmade clay textures, stop-motion look", label: "Claymation", category: "Animasi", description: "Tekstur tanah liat, stop-motion handmade.", gradient: "from-orange-500 to-red-700", thumbnail: STYLE_THUMBNAILS.claymation },
  { value: "Documentary realism, natural light, handheld camera", label: "Documentary", category: "Film", description: "Realisme dokumenter, kamera genggam.", gradient: "from-stone-500 to-neutral-800", thumbnail: STYLE_THUMBNAILS.documentary },
  { value: "Cyberpunk neon, rain-slick streets, high contrast, holographic UI", label: "Cyberpunk Neon", category: "Sci-Fi", description: "Neon, jalan basah, kontras tinggi, hologram.", gradient: "from-fuchsia-600 to-cyan-700", thumbnail: STYLE_THUMBNAILS.cyberpunk_neon },
  { value: "Pixar 3D, bright saturated colors, expressive faces, soft global illumination", label: "Pixar 3D", category: "Animasi", description: "3D cerah, ekspresif, pencahayaan global lembut.", gradient: "from-yellow-400 to-orange-600", thumbnail: STYLE_THUMBNAILS.pixar_3d },
  { value: "Film noir, black and white, dramatic shadows, 1940s aesthetic", label: "Film Noir", category: "Film", description: "Hitam-putih, bayangan dramatis, era 1940-an.", gradient: "from-gray-400 to-black", thumbnail: STYLE_THUMBNAILS.film_noir },
  { value: "Epic fantasy, golden hour, sweeping landscapes, majestic", label: "Epic Fantasy", category: "Fantasi", description: "Fantasi epik, golden hour, lanskap megah.", gradient: "from-yellow-600 to-amber-900", thumbnail: STYLE_THUMBNAILS.epic_fantasy },
  { value: "Minimalist modern, clean white space, soft pastel tones, elegant", label: "Minimalist Modern", category: "Modern", description: "Minimalis, ruang putih, pastel lembut.", gradient: "from-rose-200 to-slate-300", thumbnail: STYLE_THUMBNAILS.minimalist_modern },
  { value: "Retro 80s VHS, synthwave colors, scanlines, nostalgic", label: "Retro VHS 80s", category: "Retro", description: "VHS 80-an, synthwave, scanlines nostalgia.", gradient: "from-violet-600 to-pink-500", thumbnail: STYLE_THUMBNAILS.retro_vhs_80s },
  { value: "Watercolor illustration, soft edges, pastel palette, dreamy", label: "Watercolor Dream", category: "Ilustrasi", description: "Ilustrasi watercolor, tepi lembut, pastel.", gradient: "from-sky-300 to-pink-300", thumbnail: STYLE_THUMBNAILS.watercolor_dream },
  { value: "Hyper-realistic product photography, studio lighting, ultra sharp", label: "Product Photo", category: "Komerial", description: "Foto produk hyper-realistis, studio lighting.", gradient: "from-gray-200 to-gray-600", thumbnail: STYLE_THUMBNAILS.product_photo },
  { value: "Amateur phone camera footage, handheld with slight shake, imperfect framing, unedited straight-out-of-camera look, auto white balance, flat contrast, no color grading, no filters, no cinematic lighting, harsh or mixed practical lighting, visible sensor noise, slight overexposure, realistic skin texture, casual everyday smartphone video", label: "Amateur Phone Camera", category: "Amateur", description: "Kamera HP dipegang tangan, goyangan halus, framing tidak sempurna, warna dan cahaya apa adanya tanpa editing, grading, atau filter.", gradient: "from-lime-200 via-stone-400 to-slate-600" },
];
