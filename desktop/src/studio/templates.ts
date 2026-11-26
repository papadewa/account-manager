import type { CanvasExtraNode, FlowTemplate } from "./types";

export const STUDIO_TEMPLATES: FlowTemplate[] = [
  // --- CREATOR TEMPLATES ---
  {
    id: "viral-shorts",
    title: "Viral Faceless Shorts / TikTok",
    category: "creator",
    badge: "🔥 Trending",
    description: "Format vertikal 9:16 untuk fakta unik, sains, sejarah, dan misteri dengan pergantian adegan cepat per 3 detik & auto-subtitle.",
    aspectRatio: "9:16",
    estimatedDuration: "30s",
    thumbnailUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Misteri Laut Terdalam",
      aspectRatio: "9:16",
      directorPreset: "Viral Shorts",
      burnSubtitles: true,
      autoDuckingDb: -18,
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      soundtrack: {
        prompt: "Phonk fast-paced atmospheric dark energetic beat, 130 BPM",
        genreOrMood: "Dark Phonk / Upbeat",
        durationSeconds: 30,
        volume: 0.25,
        status: "idle"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Massive dark ocean trench underwater, bioluminescent jellyfish glowing softly, 4k vertical cinematic",
          narration: "Di kedalaman 11.000 meter di bawah samudra, tekanan air mampu meremukkan kapal selam baja.",
          sfx: "Deep underwater drone and bubbles",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Terrifying deep-sea anglerfish glowing lure in dark abyss water, macro shot",
          narration: "Hanya sedikit makhluk yang mampu bertahan dalam kegelapan abadi ini.",
          sfx: "Eerie low hum",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Glowing thermal vents erupting black smoke on the seabed, eerie volcanic light",
          narration: "Suhu air di sekitar ventilasi vulkanik ini bisa mencapai lebih dari 400 derajat Celcius.",
          sfx: "Volcanic rumble",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "POV",
          characters: [],
          visualPrompt: "POV camera of exploration submarine spotlight illuminating strange massive fossil imprint",
          narration: "Namun baru-baru ini peneliti menangkap sinyal misterius yang belum pernah terdengar sebelumnya.",
          sfx: "Sonar ping sound",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Gigantic shadow moving slowly in distance behind underwater trench cliff",
          narration: "Apakah menurut kalian ada makhluk purba raksasa yang masih bersembunyi di sana?",
          sfx: "Deep monstrous low resonance",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-6",
          shotNumber: 6,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Text reveal on dark ocean surface ripples with glowing typography, fast camera zoom",
          narration: "Tulis pendapatmu di kolom komentar dan ikuti channel ini untuk misteri berikutnya!",
          sfx: "Cinematic impact hit",
          durationSeconds: 5,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "cinematic-film",
    title: "Cinematic Sci-Fi / Film Teaser",
    category: "film",
    badge: "🎬 Cinema",
    description: "Format layar lebar 16:9 / 2.39:1 dengan slot foto karakter (@hero, @villain), kamera anamorphic, dan skor orkestra megah.",
    aspectRatio: "16:9",
    estimatedDuration: "1m 15s",
    thumbnailUrl: "https://images.unsplash.com/photo-1578632767115-351597cf2477?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Martian Dawn",
      aspectRatio: "16:9",
      directorPreset: "Cinematic Film",
      burnSubtitles: false,
      autoDuckingDb: -16,
      characters: [
        {
          id: "@hero",
          name: "Viktor (Astronot)",
          description: "Astronot tangguh mengenakan baju luar angkasa usang dengan visor helm emas."
        }
      ],
      soundtrack: {
        prompt: "Epic hybrid orchestral trailer braam with slow brass crescendo, 70 BPM",
        genreOrMood: "Cinematic Orchestral",
        durationSeconds: 75,
        volume: 0.35,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: ["@hero"],
          visualPrompt: "Wide anamorphic pan across red Martian canyon during sunset, drone sweep with intense dust backlight",
          narration: "Hari ke-400 di Mars. Badai debu akhirnya mereda, namun yang tertinggal bukan lagi dunia yang sama.",
          sfx: "Wind howling (40%)",
          durationSeconds: 10,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Close-up",
          characters: ["@hero"],
          visualPrompt: "Close-up of @hero helmet visor reflecting golden alien sunset and massive black monolith",
          narration: "(Suara nafas berat di dalam helm)",
          sfx: "Heavy breathing inside helmet",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Drone",
          characters: ["@hero"],
          visualPrompt: "Heavy exploration rover tracks pressing deep into crimson dust, headlights slicing dense red fog",
          narration: "Sinyal transmisi kuno itu tidak berasal dari bumi.",
          sfx: "Rover engine hum and radar beep",
          durationSeconds: 12,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Ancient towering geometric spire carved from obsidian alien mineral, pulsating faint cyan light",
          narration: "Sebuah peradaban yang tertidur selama jutaan tahun...",
          sfx: "Sub-bass rumble and crystalline resonance",
          durationSeconds: 11,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Medium",
          characters: ["@hero"],
          visualPrompt: "@hero reaching gauntlet forward, biometric HUD flickering with unknown language frequency",
          narration: "...kini mulai merespons kehadiran kita.",
          sfx: "Electric static crackle",
          durationSeconds: 10,
          status: "idle"
        },
        {
          id: "shot-6",
          shotNumber: 6,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Drone pulling back thousands of feet into Martian orbit, revealing monumental subterranean network",
          narration: "Dan gerbang kehancuran galaksi perlahan terbuka.",
          sfx: "Orchestral climax hit and wind roar",
          durationSeconds: 14,
          status: "idle"
        },
        {
          id: "shot-7",
          shotNumber: 7,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Hard cut to black with embossed glowing title 'MARTIAN DAWN', deep cinematic impact hit",
          narration: "Segera di bioskop seluruh dunia.",
          sfx: "Cinematic trailer braam",
          durationSeconds: 10,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "deep-doc",
    title: "Deep History & Mystery Explainer",
    category: "creator",
    badge: "🎙️ High CPM",
    description: "Dokumenter sejarah mendalam, arsip kuno, dan sains populer 16:9 dengan narasi berbobot dan transisi halus.",
    aspectRatio: "16:9",
    estimatedDuration: "3m 30s",
    thumbnailUrl: "https://images.unsplash.com/photo-1552832230-c0197dd311b5?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Runtuhnya Pompeii",
      aspectRatio: "16:9",
      directorPreset: "Deep Documentary",
      burnSubtitles: true,
      autoDuckingDb: -20,
      soundtrack: {
        prompt: "Ancient historical Roman ambient atmospheric strings and subtle war drums",
        genreOrMood: "Historical Ambient",
        durationSeconds: 210,
        volume: 0.2,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Ancient Roman streets of Pompeii bustling with citizens under sunny sky, vintage 35mm film grain",
          narration: "Tahun 79 Masehi. Kota Pompeii berkembang pesat di bawah bayang-bayang Gunung Vesuvius yang tampak tenang.",
          durationSeconds: 10,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Distant Mount Vesuvius looming silently behind olive groves, faint sulfur smoke curling from peak",
          narration: "Tak ada warga yang menyadari bahwa keheningan gunung tersebut adalah awal dari malapetaka terbesar zaman kuno.",
          sfx: "Distant subterranean rumble",
          durationSeconds: 9,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Artisan painter hand applying pigment to mythological fresco inside Pompeian domus, flickering oil lamp",
          narration: "Kehidupan seni dan kebudayaan Romawi yang megah berlangsung normal hingga fajar terakhir itu tiba.",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Ground tremors rippling through stone fountain water, flock of birds scattering from temple rooftop in panic",
          narration: "Tepat pukul satu siang, bumi berguncang hebat dan langit Mediterania mulai berubah kelam.",
          sfx: "Earthquake low rumble and birds fluttering",
          durationSeconds: 11,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Towering pyroclastic ash column erupting 30 kilometers into stratosphere, turning midday sky pitch black",
          narration: "Awan piroklastik setinggi tiga puluh kilometer mengubur seluruh peradaban dalam hitungan jam.",
          sfx: "Volcanic explosion and howling storm",
          durationSeconds: 12,
          status: "idle"
        },
        {
          id: "shot-6",
          shotNumber: 6,
          shotType: "POV",
          characters: [],
          visualPrompt: "Modern archaeologists carefully brushing volcanic ash from perfectly preserved mosaic tile floor",
          narration: "Dua ribu tahun kemudian, reruntuhan ini kembali bersuara menceritakan detik-detik terakhir mereka.",
          sfx: "Archaeological brush on stone",
          durationSeconds: 10,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "lofi-ambience",
    title: "Lofi & Relaxing Ambience Stream",
    category: "ambience",
    badge: "☕ Evergreen",
    description: "Visual estetik 15s seamless loop untuk pemandangan kopi/hujan. Klip otomatis dapat di-loop pada timeline hingga 15 menit tanpa render ulang.",
    aspectRatio: "16:9",
    estimatedDuration: "15s (Loop ke 15m)",
    thumbnailUrl: "https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Cozy Cyberpunk Coffee Shop",
      aspectRatio: "16:9",
      directorPreset: "Ambience Looper",
      burnSubtitles: false,
      autoDuckingDb: 0,
      soundtrack: {
        prompt: "Nostalgic chillhop lofi study beats, warm vinyl crackle, mellow electric piano, 72 BPM",
        genreOrMood: "Lofi Chillhop",
        durationSeconds: 900,
        volume: 0.7,
        status: "idle"
      },
      voiceover: {
        voiceName: "none",
        volume: 0,
        status: "completed"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Cozy coffee shop interior overlooking futuristic rainy neon city at night, rain drops on glass window, warm lighting, perfect seamless 4k loop",
          sfx: "Soft rain against glass and distant cafe chatter",
          durationSeconds: 15,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "horror-creepypasta",
    title: "Horror & Creepypasta Storytelling",
    category: "creator",
    badge: "👻 Spooky",
    description: "Cerita misteri malam hari, mitologi horor, visual gelap berkabut, efek detak jantung, dan narasi bisikan tegang.",
    aspectRatio: "9:16",
    estimatedDuration: "1m",
    thumbnailUrl: "https://images.unsplash.com/photo-1509114397022-ed747cca3f65?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Jangan Pernah Menoleh",
      aspectRatio: "9:16",
      directorPreset: "Horror Suspense",
      burnSubtitles: true,
      autoDuckingDb: -18,
      soundtrack: {
        prompt: "Deep dark ambient sub drone, slow heartbeat pulse, eerie violin dissonance",
        genreOrMood: "Horror Drone",
        durationSeconds: 60,
        volume: 0.3,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      characters: [
        {
          id: "@watcher",
          name: "The Watcher",
          description: "Sosok tinggi kurus tidak wajar, tubuh seluruhnya hitam pekat, mata merah menyala, berdiri diam di antara pepohonan mati."
        }
      ],
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "POV",
          characters: [],
          visualPrompt: "First person POV walking slowly through dark misty forest at midnight, flashlight flickering on tall trees",
          narration: "Jika suatu malam kamu berjalan sendirian di hutan dan mendengar namamu dipanggil dari belakang...",
          sfx: "Footsteps on dry leaves and wind howling",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Flashlight beam catching strange occult carving on warped pine bark, fresh resin dripping slowly",
          narration: "...jangan pernah sekali pun kamu menoleh atau menjawab suara itu.",
          sfx: "Eerie high pitched violin screech",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "POV",
          characters: [],
          visualPrompt: "Extreme close-up of eye dilating in terror, heavy breath fogging cold night air as twigs snap loudly behind",
          narration: "Suara langkah kaki itu makin mendekat, hanya berjarak beberapa senti tepat di belakang tengkukmu.",
          sfx: "Heavy panting and branch snap",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Medium",
          characters: ["@watcher"],
          visualPrompt: "Tall unnaturally slender silhouette standing motionless between two dead trees in dense mist, glowing red eyes",
          narration: "Bentuk bayangan hitam itu tidak memiliki wajah manusia.",
          sfx: "Low demonic whisper resonance",
          durationSeconds: 7,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "POV",
          characters: [],
          visualPrompt: "Panic sprint through dark tangled thorns, camera shaking violently, breath gasping, flashlight dropping to mud",
          narration: "Kamu berlari sekuat tenaga, tapi jalan keluar hutan terasa tak berujung.",
          sfx: "Rapid heartbeat and frantic running breaths",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-6",
          shotNumber: 6,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Sudden dead-end clearing with ancient dilapidated wooden cabin door creaking open inward by itself",
          narration: "Dan satu-satunya tempat berlindung justru menanti kedatanganmu.",
          sfx: "Heavy door creak and sub drop",
          durationSeconds: 8,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "children-storybook",
    title: "Children & Animated Storybook",
    category: "creator",
    badge: "📖 Kids",
    description: "Dongeng anak ceria dengan visual animasi 3D kartun / Studio Ghibli watercolor dan suara wanita ramah bersahabat.",
    aspectRatio: "16:9",
    estimatedDuration: "2m",
    thumbnailUrl: "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Petualangan Kiki si Kucing",
      aspectRatio: "16:9",
      directorPreset: "3D Animation Cute",
      burnSubtitles: true,
      autoDuckingDb: -15,
      soundtrack: {
        prompt: "Playful cheerful acoustic guitar with light xylophone and flute, 100 BPM",
        genreOrMood: "Playful Kids Acoustic",
        durationSeconds: 120,
        volume: 0.25,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-GadisNeural",
        volume: 1,
        status: "idle"
      },
      characters: [
        {
          id: "@kiki",
          name: "Kiki si Kucing",
          description: "Anak kucing putih fluffy bermata biru, memakai jas hujan kuning kecil, ekspresif dan ceria."
        },
        {
          id: "@boni",
          name: "Boni si Anak Anjing",
          description: "Anak anjing golden retriever bertelinga floppy, ekor lebat, selalu membawa tongkat kayu mainan."
        }
      ],
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Medium",
          characters: ["@kiki"],
          visualPrompt: "Cute fluffy white kitten wearing tiny yellow raincoat playing in sunlit puddle, Studio Ghibli watercolor style 4k",
          narration: "Pagi yang cerah menyambut Kiki si anak kucing yang sangat gemar menjelajah taman bunga.",
          sfx: "Gentle bird chirp",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Wide",
          characters: ["@kiki", "@boni"],
          visualPrompt: "Friendly floppy-eared golden puppy bounds over holding a sparkling wooden toy wand in mouth",
          narration: "Tiba-tiba, Boni si anak anjing yang ceria datang mengajak Kiki mencari harta karun pelangi.",
          sfx: "Puppy joyful bark and bell chime",
          durationSeconds: 7,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Medium",
          characters: ["@kiki", "@boni"],
          visualPrompt: "Shimmering rainbow bridge magically appears across sparkling brook, colorful butterflies swirling around",
          narration: "Bersama-sama, mereka melintasi jembatan pelangi ajaib dengan penuh tawa gembira.",
          sfx: "Magic sparkle chime",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Close-up",
          characters: ["@kiki", "@boni"],
          visualPrompt: "Kitten and puppy discover miniature fairy treehouse with glowing lanterns and friendly squirrel wave",
          narration: "Di ujung pelangi, mereka menemukan rumah pohon mini dan sahabat-sahabat baru yang hangat.",
          sfx: "Gentle giggles and acoustic strum",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Wide",
          characters: ["@kiki", "@boni"],
          visualPrompt: "Warm golden sunset over gentle grassy hill as all animal friends enjoy honey strawberry picnic together",
          narration: "Sahabat sejati selalu membuat petualangan sederhana terasa luar biasa.",
          sfx: "Happy whistling and warm string swell",
          durationSeconds: 9,
          status: "idle"
        }
      ]
    }
  },

  // --- ADS & COMMERCIAL TEMPLATES ---
  {
    id: "ads-ugc-pas",
    title: "UGC Problem-Agitate-Solution Ad",
    category: "ads",
    badge: "💰 High Convert",
    description: "Formula iklan TikTok & Reels Ads paling ampuh (Hook Masalah -> Agitasi -> Solusi Produk -> Call to Action).",
    aspectRatio: "9:16",
    estimatedDuration: "25s",
    thumbnailUrl: "https://images.unsplash.com/photo-1556228720-195a672e8a03?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Solusi Cepat Mengatasi Masalah",
      aspectRatio: "9:16",
      directorPreset: "UGC Viral Ad",
      burnSubtitles: true,
      autoDuckingDb: -16,
      soundtrack: {
        prompt: "Energetic trending pop beat for TikTok commercial, snappy claps, 120 BPM",
        genreOrMood: "Trendy Commercial Pop",
        durationSeconds: 25,
        volume: 0.2,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-GadisNeural",
        volume: 1,
        status: "idle"
      },
      characters: [
        {
          id: "@maya",
          name: "Maya",
          description: "Perempuan Indonesia 27 tahun, rambut hitam diikat messy bun, kulit glowing natural, memakai kaus putih bersih dan cardigan beige."
        }
      ],
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Close-up",
          characters: ["@maya"],
          visualPrompt: "Frustrated young woman looking at messy skincare products on bathroom vanity, relatable real lighting",
          narration: "Kalian ngerasa gak sih, udah coba puluhan produk tapi kulit wajah masih kusam dan kering?",
          durationSeconds: 4,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Medium",
          characters: ["@maya"],
          visualPrompt: "Woman touching cheek looking in mirror with concern under soft natural light",
          narration: "Apalagi kalau ada acara penting tapi bekas jerawat susah banget pudarnya.",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Glowing luxury serum bottle standing in clean studio lighting with morning sunlight reflection",
          narration: "Sampai akhirnya aku nemuin serum ini, teksturnya ringan dan formulanya langsung meresap ke kulit.",
          sfx: "Pleasant magical chime",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Close-up",
          characters: ["@maya"],
          visualPrompt: "Close-up of radiant glowing cheek skin with natural dewy texture, smiling happily",
          narration: "Dalam 7 hari pemakaian rutin, kulit terasa jauh lebih kenyal, cerah, dan glowing alami!",
          sfx: "Soft sparkle sound",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Medium",
          characters: ["@maya"],
          visualPrompt: "Person pointing excited towards bottom left corner of screen where promo tag glows",
          narration: "Mumpung lagi ada promo spesial, klik keranjang kuning di bawah sekarang sebelum kehabisan!",
          sfx: "Pop alert chime",
          durationSeconds: 5,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "ads-luxury-brand",
    title: "Luxury Brand & Aesthetic Commercial",
    category: "ads",
    badge: "💎 Luxury",
    description: "Iklan sinematik bergaya brand mewah kelas dunia untuk parfum, skincare, perhiasan, dan mobil (slow-motion, macro-shot).",
    aspectRatio: "16:9",
    estimatedDuration: "30s",
    thumbnailUrl: "https://images.unsplash.com/photo-1523293182086-7651a899d37f?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "The Essence of Luxury",
      aspectRatio: "16:9",
      directorPreset: "Luxury Cinematic",
      burnSubtitles: false,
      autoDuckingDb: -14,
      soundtrack: {
        prompt: "Ultra-luxury minimal piano notes with warm ambient pad, subtle high-end fashion runway atmosphere",
        genreOrMood: "Minimalist Luxury",
        durationSeconds: 30,
        volume: 0.4,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      characters: [
        {
          id: "@elena",
          name: "Elena",
          description: "Model perempuan elegan usia 30-an, rambut hitam sleek, gaun sutra hitam mengalir, perhiasan emas minimalis, ekspresi tenang dan percaya diri."
        }
      ],
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Slow-motion water droplet splashing against a crystal perfume bottle with golden fluid, rays of sunset light refracting, 8k macro",
          narration: "Ketenangan sejati tidak diciptakan, ia ditemukan.",
          sfx: "Clean water splash sound",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Wide",
          characters: ["@elena"],
          visualPrompt: "Elegant woman in flowing black silk gown walking across modern marble architecture at golden hour",
          narration: "Sebuah harmoni antara kemewahan abadi dan keanggunan modern.",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Extreme close-up of mist spraying from perfume nozzle in super slow motion, golden backlight",
          narration: "Aroma botani langka yang memikat setiap indra.",
          sfx: "Subtle mist whisper",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Medium",
          characters: ["@elena"],
          visualPrompt: "Woman turning towards camera with subtle enigmatic smile, silhouette against architectural glass window",
          narration: "Hadirkan kehadiran yang tak terlupakan di setiap langkahmu.",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Brand logo embossing on luxury leather box with soft gold foil reflection, dark minimalist studio",
          narration: "The Royal Essence. Temukan esensi kemewahan Anda.",
          sfx: "Low brass cinematic crescendo",
          durationSeconds: 6,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "ads-flash-sale",
    title: "TikTok Affiliate Flash Sale / Spill Produk",
    category: "ads",
    badge: "⚡ Fast Affiliate",
    description: "Video spill produk serba cepat (15–20s) dengan stiker Flash Sale, countdown, dan panah animasi ke keranjang kuning.",
    aspectRatio: "9:16",
    estimatedDuration: "18s",
    thumbnailUrl: "https://images.unsplash.com/photo-1607082348824-0a96f2a4b9da?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Spill Diskon Flash Sale",
      aspectRatio: "9:16",
      directorPreset: "TikTok Affiliate Fast",
      burnSubtitles: true,
      autoDuckingDb: -15,
      soundtrack: {
        prompt: "Catchy energetic upbeat TikTok dance beat with vocal chops, 126 BPM",
        genreOrMood: "TikTok Dance Pop",
        durationSeconds: 18,
        volume: 0.25,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-GadisNeural",
        volume: 1,
        status: "idle"
      },
      characters: [
        {
          id: "@dina",
          name: "Dina",
          description: "Host affiliate perempuan 24 tahun, rambut panjang bergelombang, outfit kasual cerah, energik dan ekspresif di depan kamera."
        }
      ],
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Medium",
          characters: ["@dina"],
          visualPrompt: "Excited person pointing towards bottom left corner of screen where shopping cart appears, bright studio room",
          narration: "Stop scrolling! Yang lagi cari barang viral ini, hari ini lagi ada diskon 50% di keranjang kuning!",
          sfx: "Pop alert sound",
          durationSeconds: 4,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Product unboxing showing high-grade material texture and packaging, macro camera sweep",
          narration: "Kualitas bahannya beneran premium banget, bukan barang abal-abal yang gampang rusak.",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "POV",
          characters: ["@dina"],
          visualPrompt: "First person POV holding product and demonstrating hands-on instant practical use",
          narration: "Bisa dipakai setiap hari dan bikin kerjaan rumah kalian jadi dua kali lebih gampang.",
          sfx: "Upbeat click chime",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Medium",
          characters: ["@dina"],
          visualPrompt: "Fast camera push-in with big glowing arrow pointing to yellow shopping bag icon, confetti animation",
          narration: "Voucher diskonnya terbatas cuma untuk 100 orang pertama. Buruan checkout sekarang!",
          sfx: "Cash register / win chime",
          durationSeconds: 4,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "ads-b2b-saas",
    title: "B2B & Tech / Software Explainer Ad",
    category: "ads",
    badge: "💼 B2B & SaaS",
    description: "Iklan promosi software, aplikasi, dan solusi bisnis modern untuk mendemonstrasikan efisiensi kerja dalam hitungan detik.",
    aspectRatio: "16:9",
    estimatedDuration: "35s",
    thumbnailUrl: "https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Otomasi Bisnis Masa Depan",
      aspectRatio: "16:9",
      directorPreset: "Corporate Tech",
      burnSubtitles: true,
      autoDuckingDb: -18,
      soundtrack: {
        prompt: "Corporate modern tech synthwave with driving bassline and optimistic piano, 118 BPM",
        genreOrMood: "Tech Corporate",
        durationSeconds: 35,
        volume: 0.22,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Modern high-tech glass office at late night, frustrated team drowning in messy spreadsheets and manual reports, dim moody blue light",
          narration: "Berapa banyak waktu kerja berharga yang tim Anda habiskan setiap hari hanya untuk entri data manual yang berulang?",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Smooth camera pan transitioning into ultra-modern automated cloud SaaS dashboard, clean UI glowing neon blue and purple",
          narration: "Kini hadir satu platform terpusat yang mengotomasi seluruh operasional bisnis Anda secara real-time.",
          sfx: "Tech interface swoop and chime",
          durationSeconds: 7,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Macro screen recording of AI workflow node triggers processing thousands of customer pipelines in milliseconds",
          narration: "Integrasikan database, kelola ribuan akun, dan otomatiskan pipeline tanpa menulis satu baris kode pun.",
          sfx: "Fast data processing blips",
          durationSeconds: 8,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Bright sunlit creative boardroom, smiling executive team celebrating as dashboard analytics reach 300% growth target",
          narration: "Tingkatkan produktivitas hingga tiga ratus persen dan biarkan tim Anda fokus pada strategi besar.",
          sfx: "Positive achievement chime",
          durationSeconds: 7,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Sleek 3D corporate logo reveal with floating glowing glass card and 'Coba Gratis 14 Hari' CTA button",
          narration: "Mulai transformasi efisiensi bisnis Anda hari ini. Coba gratis 14 hari tanpa kartu kredit.",
          sfx: "Corporate branding warm chord",
          durationSeconds: 7,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "motion-graphics",
    title: "Motion Graphics Explainer",
    category: "motion",
    badge: "✨ Motion Graphics",
    description: "Explainer berbasis plate grafik bersih tanpa teks dari Flow, lalu kinetic typography, kartu angka, dan end-card dikirim sebagai overlay T1 bertiming dengan crossfade antar plate.",
    aspectRatio: "16:9",
    estimatedDuration: "30s",
    thumbnailUrl: "https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Angka di Balik Pertumbuhan",
      aspectRatio: "16:9",
      directorPreset: "Motion Graphics Explainer",
      burnSubtitles: false,
      autoDuckingDb: -20,
      // Typography is a separate T1 overlay layer, not baked into the generated
      // plate: AI video cannot spell reliably, drawtext can. Timings follow the
      // 6s plates minus the 0.35s crossfades (starts: 0 / 5.65 / 11.3 / 16.95 / 22.6).
      overlays: [
        {
          id: "mograph-type-1",
          kind: "text",
          title: "Angka pembuka",
          text: "3 ANGKA",
          startTime: 0.8,
          duration: 4.4,
          sourceDuration: 4.4,
          trimStart: 0,
          x: 0,
          y: -0.02,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
          textStyle: {
            fontScale: 0.14,
            color: "#F2E7CE",
            outlineColor: "#000000",
            outlineWidth: 0,
            align: "center",
            background: "#000000",
            backgroundOpacity: 0,
            bold: true,
          },
        },
        {
          id: "mograph-type-2",
          kind: "text",
          title: "Kartu statistik",
          text: "PRODUKTIVITAS 3×",
          startTime: 6.2,
          duration: 3.8,
          sourceDuration: 3.8,
          trimStart: 0,
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
          textStyle: {
            fontScale: 0.09,
            color: "#F2E7CE",
            outlineColor: "#000000",
            outlineWidth: 0,
            align: "center",
            background: "#000000",
            backgroundOpacity: 0,
            bold: true,
          },
        },
        {
          id: "mograph-type-3",
          kind: "text",
          title: "Sistem terhubung",
          text: "SATU SISTEM TERHUBUNG",
          startTime: 11.6,
          duration: 4.8,
          sourceDuration: 4.8,
          trimStart: 0,
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
          textStyle: {
            fontScale: 0.075,
            color: "#F2E7CE",
            outlineColor: "#000000",
            outlineWidth: 0,
            align: "center",
            background: "#000000",
            backgroundOpacity: 0,
            bold: true,
          },
        },
        {
          id: "mograph-type-4",
          kind: "text",
          title: "Chart bulanan",
          text: "PERTUMBUHAN TIAP BULAN",
          startTime: 17.2,
          duration: 4.7,
          sourceDuration: 4.7,
          trimStart: 0,
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
          textStyle: {
            fontScale: 0.075,
            color: "#F2E7CE",
            outlineColor: "#000000",
            outlineWidth: 0,
            align: "center",
            background: "#000000",
            backgroundOpacity: 0,
            bold: true,
          },
        },
        {
          id: "mograph-type-5",
          kind: "text",
          title: "End card CTA",
          text: "MULAI SEKARANG",
          startTime: 23.0,
          duration: 5.0,
          sourceDuration: 5.0,
          trimStart: 0,
          x: 0,
          y: 0.02,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
          textStyle: {
            fontScale: 0.1,
            color: "#F2E7CE",
            outlineColor: "#000000",
            outlineWidth: 0,
            align: "center",
            background: "#0B1220",
            backgroundOpacity: 0.55,
            bold: true,
          },
        },
      ],
      soundtrack: {
        prompt: "Clean modern corporate synth with soft arpeggio and steady electronic pulse, 118 BPM",
        genreOrMood: "Modern Corporate Synth",
        durationSeconds: 30,
        volume: 0.24,
        status: "idle"
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1,
        status: "idle"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Flat dark navy motion-graphics stage with a slowly drifting grid floor and empty centre area, light streak sweep, no text, no letters, no numbers, locked camera, 4k",
          transitionIn: { type: "fade", durationSeconds: 0.4 },
          narration: "Tiga angka ini mengubah cara kita bekerja tahun ini.",
          sfx: "Heavy typographic impact hit",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Three blank frosted glass cards floating over a dark navy background, soft ambient glow, clean isometric composition, empty centre for typography, no text, no numbers, locked camera, 4k motion graphics",
          transitionIn: { type: "crossfade", durationSeconds: 0.35 },
          narration: "Produktivitas naik tiga kali lipat dalam satu kuartal.",
          sfx: "Soft digital counter ticks",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Isometric icon grid assembling tile by tile, gradient connector lines drawing on, dark navy background, no text, no labels, locked camera, smooth motion design, 4k",
          transitionIn: { type: "crossfade", durationSeconds: 0.35 },
          narration: "Semua alur kerja kini terhubung dalam satu sistem.",
          sfx: "Light UI whoosh",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Bar chart columns rising with cyan and gold gradient on a dark navy stage, empty right side for a caption, no numbers, no axis labels, no text, locked camera, particle dust, 4k motion graphics",
          transitionIn: { type: "crossfade", durationSeconds: 0.35 },
          narration: "Dan pertumbuhannya masih berlanjut setiap bulan.",
          sfx: "Rising synth swell",
          durationSeconds: 6,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Minimal dark premium end-card stage with soft radial glow, empty lockup area and a thin underline sweep, no logo, no text, locked camera, 4k motion graphics",
          transitionIn: { type: "crossfade", durationSeconds: 0.35 },
          narration: "Mulai sekarang, sebelum kompetitor mendahului Anda.",
          sfx: "Warm brand chord and click",
          durationSeconds: 6,
          status: "idle"
        }
      ]
    }
  },
  {
    id: "motion-control",
    title: "Motion Control & Camera Move",
    category: "motion",
    badge: "🎥 Motion Control",
    description: "Showcase produk dengan satu gerakan kamera kontinu per shot (orbit, crane push-in, macro lock-off, whip pan) yang disambung match cut dan transisi slide, plus crop transform di timeline untuk menegaskan gerak.",
    aspectRatio: "16:9",
    estimatedDuration: "24s",
    thumbnailUrl: "https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=800&q=80",
    defaultProject: {
      title: "Presisi dalam Gerak",
      aspectRatio: "16:9",
      directorPreset: "Motion Control Showcase",
      burnSubtitles: false,
      autoDuckingDb: -16,
      // No narration: the camera move and mechanical SFX carry the cut. The only
      // text is the closing spec card, delivered as a T1 overlay on the final shot.
      overlays: [
        {
          id: "mocontrol-card",
          kind: "text",
          title: "Spec end card",
          text: "PRECISION IN MOTION",
          startTime: 20.2,
          duration: 3.2,
          sourceDuration: 3.2,
          trimStart: 0,
          x: 0.16,
          y: 0.24,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
          textStyle: {
            fontScale: 0.06,
            color: "#F2E7CE",
            outlineColor: "#000000",
            outlineWidth: 0,
            align: "left",
            background: "#000000",
            backgroundOpacity: 0,
            bold: true,
          },
        },
      ],
      soundtrack: {
        prompt: "Percussive cinematic tech groove with tight bass pulses and metallic ticks, 124 BPM",
        genreOrMood: "Percussive Tech Cinematic",
        durationSeconds: 24,
        volume: 0.32,
        status: "idle"
      },
      voiceover: {
        voiceName: "none",
        volume: 0,
        status: "completed"
      },
      shots: [
        {
          id: "shot-1",
          shotNumber: 1,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Single continuous motorized orbit around a precision cinema lens on black acrylic: starts on the front glass element, ends on the engraved focus ring, constant speed, no cuts, no handheld shake, split rim lighting, 4k macro",
          transform: { x: 0.05, y: 0, scale: 1.12, rotation: 0, opacity: 1 },
          transitionIn: { type: "fade", durationSeconds: 0.4 },
          sfx: "Servo whir and mechanical click",
          durationSeconds: 4,
          status: "idle"
        },
        {
          id: "shot-2",
          shotNumber: 2,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Match cut on rotation: spinning brushed metal ring filling frame, starts tight on the machined texture and ends on the edge highlight, one continuous take with a subtle 15% push, high shutter clarity, motion control rig",
          transform: { x: -0.04, y: 0, scale: 1.08, rotation: 0, opacity: 1 },
          transitionIn: { type: "crossfade", durationSeconds: 0.15 },
          sfx: "Fast whoosh with reverse tail",
          durationSeconds: 4,
          status: "idle"
        },
        {
          id: "shot-3",
          shotNumber: 3,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Motorized crane move on a dark studio set: starts high and wide above a hero product on a rotating pedestal, descends and pushes in to a medium three-quarter view, one continuous take, volumetric haze, no handheld shake, 4k",
          transitionIn: { type: "cut", durationSeconds: 0 },
          sfx: "Low cinematic rumble",
          durationSeconds: 5,
          status: "idle"
        },
        {
          id: "shot-4",
          shotNumber: 4,
          shotType: "Close-up",
          characters: [],
          visualPrompt: "Locked-off macro of liquid swirling inside a glass chamber: camera completely static, only the liquid moves, no camera shake, ultra sharp focus, dramatic rim light, single continuous take",
          transform: { x: 0.02, y: -0.02, scale: 1.15, rotation: 0, opacity: 1 },
          sfx: "Subtle liquid movement",
          durationSeconds: 4,
          status: "idle"
        },
        {
          id: "shot-5",
          shotNumber: 5,
          shotType: "POV",
          characters: [],
          visualPrompt: "Whip pan through a tunnel of light strips: camera rotates fast from left to right, decelerates into a clean white void, continuous movement, natural motion blur, motion control rig",
          transform: { x: 0, y: 0, scale: 1.06, rotation: 0, opacity: 1 },
          transitionIn: { type: "slide-left", durationSeconds: 0.18 },
          sfx: "Sharp whip transition",
          durationSeconds: 3,
          status: "idle"
        },
        {
          id: "shot-6",
          shotNumber: 6,
          shotType: "Medium",
          characters: [],
          visualPrompt: "Slow automated turntable rotation of a hero product on a reflective plinth: starts front-on and ends at a three-quarter angle, camera locked with a 3% push, empty right side for a spec card, no text in frame, one continuous take, 4k product film",
          transform: { x: 0, y: 0, scale: 1.02, rotation: 0, opacity: 1 },
          transitionIn: { type: "crossfade", durationSeconds: 0.25 },
          sfx: "Final mechanical lock and warm chord",
          durationSeconds: 4,
          status: "idle"
        }
      ]
    }
  }
];

export interface TemplateCanvasExample {
  node: CanvasExtraNode;
  /** 1-based shot numbers this card is wired into. */
  shotNumbers: number[];
}

/**
 * Canvas examples seeded when a template is opened. Each template only carries
 * the cards its production actually needs: a faceless short may need direction
 * + archival footage, a product ad needs a character + hero property, and a
 * documentary may need a moodboard + archival footage. Cards are wired to real
 * shots so users can trace how each card changes the prompt or overlay.
 */
export const TEMPLATE_CANVAS_EXAMPLES: Record<string, TemplateCanvasExample[]> = {
  "viral-shorts": [
    {
      node: {
        id: "tpl-viral-text",
        kind: "text",
        label: "Arahan visual",
        text: "Dokumenter bawah laut sinematik, bioluminesensi teal, handheld urgency, tanpa teks di layar kecuali CTA akhir.",
      },
      shotNumbers: [1, 2, 3, 4, 5, 6],
    },
    {
      node: {
        id: "tpl-viral-image",
        kind: "image",
        label: "Moodboard palung laut",
        mediaUrl: "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=800&q=80",
        text: "Air hitam pekat, cahaya biru dari bioluminesensi, partikel plankton, kontras tinggi.",
      },
      shotNumbers: [1, 4],
    },
    {
      node: {
        id: "tpl-viral-video",
        kind: "video",
        label: "Footage arsip kapal selam",
        text: "Sisipkan footage instrumen kapal selam, sonar hijau, dan lampu sorot yang menyapu kegelapan.",
      },
      shotNumbers: [4],
    },
  ],
  "cinematic-film": [
    {
      node: {
        id: "tpl-cinema-text",
        kind: "text",
        label: "Arahan kamera",
        text: "Anamorphic 2.39:1, debu merah Mars, siluet backlight, trailer pacing lambat dengan satu braam di akhir.",
      },
      shotNumbers: [1, 2, 3, 4, 5, 6, 7],
    },
    {
      node: {
        id: "tpl-cinema-image",
        kind: "image",
        label: "Moodboard Mars",
        mediaUrl: "https://images.unsplash.com/photo-1614728894747-a83421e2b9c9?auto=format&fit=crop&w=800&q=80",
        text: "Langit oranye gelap, debu halus, batu vulkanik, satu sumber cahaya matahari rendah.",
      },
      shotNumbers: [1, 3, 6],
    },
    {
      node: {
        id: "tpl-cinema-property",
        kind: "property",
        label: "Monolith obsidian",
        mediaUrl: "https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=800&q=80",
        text: "Spire geometris raksasa dari mineral obsidian, retakan sian pucat, permukaan memantulkan debu Mars.",
      },
      shotNumbers: [4, 6],
    },
  ],
  "deep-doc": [
    {
      node: {
        id: "tpl-doc-text",
        kind: "text",
        label: "Arahan arsip",
        text: "Grain film 35mm, warna tanah yang redup, push-in arsip lambat, tanpa gerakan kamera modern.",
      },
      shotNumbers: [1, 2, 3, 4, 5, 6],
    },
    {
      node: {
        id: "tpl-doc-image",
        kind: "image",
        label: "Moodboard Pompeii",
        mediaUrl: "https://images.unsplash.com/photo-1552832230-c0197dd311b5?auto=format&fit=crop&w=800&q=80",
        text: "Batu volkanik abu-abu, fresco pudar, cahaya matahari Mediterania, bayangan kolom Romawi.",
      },
      shotNumbers: [1, 5, 6],
    },
    {
      node: {
        id: "tpl-doc-video",
        kind: "video",
        label: "Arsip letusan",
        text: "Sisipkan footage abu vulkanik, arsip hitam putih, dan ilustrasi kolom piroklastik.",
      },
      shotNumbers: [5],
    },
  ],
  "lofi-ambience": [
    {
      node: {
        id: "tpl-lofi-text",
        kind: "text",
        label: "Arahan loop",
        text: "Kamera statis, loop seamless 15 detik, hujan di jendela, neon reflections, tanpa cuts.",
      },
      shotNumbers: [1],
    },
    {
      node: {
        id: "tpl-lofi-image",
        kind: "image",
        label: "Moodboard kafe hujan",
        mediaUrl: "https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?auto=format&fit=crop&w=800&q=80",
        text: "Interior kafe hangat, jendela basah, neon ungu-biru di luar, uap kopi tipis.",
      },
      shotNumbers: [1],
    },
    {
      node: {
        id: "tpl-lofi-property",
        kind: "property",
        label: "Cangkir kopi keramik",
        mediaUrl: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=800&q=80",
        text: "Cangkir keramik matte warna krem, uap halus, pantulan neon biru di permukaan kopi.",
      },
      shotNumbers: [1],
    },
  ],
  "horror-creepypasta": [
    {
      node: {
        id: "tpl-horror-text",
        kind: "text",
        label: "Arahan horor",
        text: "POV flashlight, grain kasar, desaturated teal, tanpa jump-scare murah, ketegangan dibangun lewat ruang kosong.",
      },
      shotNumbers: [1, 2, 3, 4, 5, 6],
    },
    {
      node: {
        id: "tpl-horror-image",
        kind: "image",
        label: "Moodboard hutan malam",
        mediaUrl: "https://images.unsplash.com/photo-1509114397022-ed747cca3f65?auto=format&fit=crop&w=800&q=80",
        text: "Kabut tebal, pohon pinus hitam, cahaya senter kuning pucat, langit tanpa bulan.",
      },
      shotNumbers: [1, 4],
    },
    {
      node: {
        id: "tpl-horror-property",
        kind: "property",
        label: "Ukiran okultisme",
        mediaUrl: "https://images.unsplash.com/photo-1509248961158-e54f6934749c?auto=format&fit=crop&w=800&q=80",
        text: "Ukiran simbol melingkar pada kulit pohon warped, resin segar menetes, tepi kayu gelap dan lembap.",
      },
      shotNumbers: [2],
    },
  ],
  "children-storybook": [
    {
      node: {
        id: "tpl-kids-text",
        kind: "text",
        label: "Arahan animasi",
        text: "Studio Ghibli watercolor, pastel lembut, kamera pelan dan ramah anak, tanpa teks menakutkan.",
      },
      shotNumbers: [1, 2, 3, 4, 5],
    },
    {
      node: {
        id: "tpl-kids-image",
        kind: "image",
        label: "Moodboard dunia peri",
        mediaUrl: "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=800&q=80",
        text: "Padang rumput pastel, jembatan pelangi, lentera kecil, kupu-kupu warna lembut.",
      },
      shotNumbers: [3, 5],
    },
    {
      node: {
        id: "tpl-kids-property",
        kind: "property",
        label: "Tongkat peri kayu",
        mediaUrl: "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=800&q=80",
        text: "Tongkat kayu kecil berukir spiral, ujung kristal kuning hangat, kilau bintang halus saat digerakkan.",
      },
      shotNumbers: [2, 3],
    },
  ],
  "ads-ugc-pas": [
    {
      node: {
        id: "tpl-ugc-text",
        kind: "text",
        label: "Arahan UGC",
        text: "Realisme iPhone selfie, cahaya jendela natural, jump cut cepat, caption besar, ekspresi jujur tanpa akting berlebihan.",
      },
      shotNumbers: [1, 2, 3, 4, 5],
    },
    {
      node: {
        id: "tpl-ugc-property",
        kind: "property",
        label: "Serum kaca amber",
        mediaUrl: "https://images.unsplash.com/photo-1620916566398-39f1143ab7be?auto=format&fit=crop&w=800&q=80",
        text: "Botol serum kaca amber dengan dropper hitam, label minimalis krem, tekstur cairan bening keemasan.",
      },
      shotNumbers: [3, 4],
    },
  ],
  "ads-luxury-brand": [
    {
      node: {
        id: "tpl-luxury-text",
        kind: "text",
        label: "Arahan luxury",
        text: "Macro slow motion, golden hour, marmer dan emas, tanpa teks di layar, pacing tenang dan percaya diri.",
      },
      shotNumbers: [1, 2, 3, 4, 5],
    },
    {
      node: {
        id: "tpl-luxury-image",
        kind: "image",
        label: "Moodboard marmer & emas",
        mediaUrl: "https://images.unsplash.com/photo-1523293182086-7651a899d37f?auto=format&fit=crop&w=800&q=80",
        text: "Marmer putih hangat, refleksi emas, bayangan arsitektural tajam, cahaya sore rendah.",
      },
      shotNumbers: [1, 3, 5],
    },
    {
      node: {
        id: "tpl-luxury-property",
        kind: "property",
        label: "Botol parfum kristal",
        mediaUrl: "https://images.unsplash.com/photo-1541643600914-78b084683601?auto=format&fit=crop&w=800&q=80",
        text: "Botol parfum kristal faceted, cairan emas, tutup logam brushed gold, logo emboss minimalis, pantulan cahaya tajam.",
      },
      shotNumbers: [1, 3, 5],
    },
  ],
  "ads-flash-sale": [
    {
      node: {
        id: "tpl-flash-text",
        kind: "text",
        label: "Arahan affiliate",
        text: "Fast cuts, caption kuning tebal, panah ke keranjang kuning, energi tinggi, durasi tiap shot di bawah 5 detik.",
      },
      shotNumbers: [1, 2, 3, 4],
    },
    {
      node: {
        id: "tpl-flash-property",
        kind: "property",
        label: "Produk flash sale",
        mediaUrl: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80",
        text: "Produk utama ditampilkan besar di tengah frame, kemasan premium, label diskon 50%, bayangan bersih.",
      },
      shotNumbers: [2],
    },
  ],
  "motion-graphics": [
    {
      node: {
        id: "tpl-mograph-text",
        kind: "text",
        label: "Aturan plate & tipografi",
        text: "Plate dari Flow wajib bersih: tanpa huruf, angka, atau logo, dan kamera terkunci. Semua kata dikirim sebagai overlay T1, muncul 0.8s setelah cut dan minimal terbaca 2s.",
      },
      shotNumbers: [1, 2, 3, 4, 5],
    },
    {
      node: {
        id: "tpl-mograph-image",
        kind: "image",
        label: "Moodboard grafis gelap",
        mediaUrl: "https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=800&q=80",
        text: "Latar navy gelap, garis gradien sian, kartu kaca buram, cahaya tepi tipis. Tanpa teks di dalam gambar dan tanpa tekstur kotor.",
      },
      shotNumbers: [2, 3],
    },
    {
      node: {
        id: "tpl-mograph-property",
        kind: "property",
        label: "Gaya kinetic type",
        mediaUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=800&q=80",
        text: "Bold, krem #F2E7CE, fontScale 0.075-0.14, outline 0, maksimal 4 kata per kartu, CTA memakai box gelap 55%.",
      },
      shotNumbers: [4, 5],
    },
  ],
  "motion-control": [
    {
      node: {
        id: "tpl-mocontrol-text",
        kind: "text",
        label: "Lembar gerak kamera",
        text: "Satu gerakan kontinu per shot: tulis frame awal lalu frame akhir. Cut saat gerak selesai, match cut pakai crossfade 0.15s, whip pan pakai slide-left 0.18s, tanpa handheld shake.",
      },
      shotNumbers: [1, 2, 3, 4, 5, 6],
    },
    {
      node: {
        id: "tpl-mocontrol-image",
        kind: "image",
        label: "Moodboard studio gelap",
        mediaUrl: "https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=800&q=80",
        text: "Studio hitam, refleksi akrilik, haze volumetrik tipis, satu lampu utama dari samping, kontras tinggi.",
      },
      shotNumbers: [1, 3, 6],
    },
    {
      node: {
        id: "tpl-mocontrol-property",
        kind: "property",
        label: "Rig & crop timeline",
        mediaUrl: "https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=800&q=80",
        text: "Orbit scale 1.12, match cut scale 1.08 x -0.04, crane full frame, macro lock-off scale 1.15, whip pan scale 1.06, turntable scale 1.02.",
      },
      shotNumbers: [1, 2, 4],
    },
  ],
  "ads-b2b-saas": [
    {
      node: {
        id: "tpl-saas-image",
        kind: "image",
        label: "Moodboard kantor modern",
        mediaUrl: "https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=800&q=80",
        text: "Kantor kaca modern, meja bersih, layar besar, cahaya biru dingin, suasana tim yang fokus.",
      },
      shotNumbers: [1, 4],
    },
    {
      node: {
        id: "tpl-saas-property",
        kind: "property",
        label: "Dashboard SaaS",
        mediaUrl: "https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=800&q=80",
        text: "Dashboard gelap dengan grafik real-time, kartu metrik biru-ungu, node workflow saling terhubung, angka pertumbuhan 300%.",
      },
      shotNumbers: [2, 3],
    },
    {
      node: {
        id: "tpl-saas-video",
        kind: "video",
        label: "Screen recording workflow",
        text: "Gunakan screen recording kursor mengotomasi pipeline dan ribuan baris data diproses.",
      },
      shotNumbers: [3],
    },
  ],
};
