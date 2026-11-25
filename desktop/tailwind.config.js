/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "./desktop/index.html",
    "./desktop/src/**/*.{js,ts,jsx,tsx}"
  ],
  theme:{
    extend:{
      colors:{
        // Phase N: theme-driven tokens. Triplets live in index.css
        // (:root = dark baseline, [data-theme="light"] = light overrides).
        // sidebar/border stay fixed so gold-ink text and gold-tinted
        // borders render identically in both themes.
        bg:"rgb(var(--t-bg) / <alpha-value>)",
        "bg-2":"rgb(var(--t-bg-2) / <alpha-value>)",
        surface:"rgb(var(--t-surface) / <alpha-value>)",
        "surface-2":"rgb(var(--t-surface-2) / <alpha-value>)",
        "surface-3":"rgb(var(--t-surface-3) / <alpha-value>)",
        sidebar:"#140F0C",
        chrome:"rgb(var(--t-chrome) / <alpha-value>)",
        accent:"rgb(var(--t-accent) / <alpha-value>)",
        "accent-hover":"rgb(var(--t-accent-hover) / <alpha-value>)",
        "accent-2":"rgb(var(--t-accent-2) / <alpha-value>)",
        "accent-ink":"rgb(var(--t-accent-ink) / <alpha-value>)",
        border:"rgb(var(--t-border) / <alpha-value>)",
        "border-strong":"rgb(var(--t-border-strong) / <alpha-value>)",
        success:"rgb(var(--t-success) / <alpha-value>)",
        warning:"rgb(var(--t-warning) / <alpha-value>)",
        danger:"rgb(var(--t-danger) / <alpha-value>)",
        "text-primary":"rgb(var(--t-text-primary) / <alpha-value>)",
        "text-secondary":"rgb(var(--t-text-secondary) / <alpha-value>)",
        "text-muted":"rgb(var(--t-text-muted) / <alpha-value>)",
      },
      fontFamily:{
        sans:["Poppins","system-ui","sans-serif"],
        mono:["JetBrains Mono","monospace"],
      },
      borderRadius:{
        "card":"20px",
        "dialog":"18px",
        "input":"12px",
      },
      boxShadow:{
        card:"0 8px 32px var(--shadow-color, rgba(0,0,0,0.5))",
        "gold-glow":"0 0 24px rgb(var(--t-glow-rgb) / 0.15)",
        "gold-glow-hover":"0 0 32px rgb(var(--t-glow-rgb) / 0.25)",
      },
      animation:{
        "fade-in":"fadeIn 200ms ease-out",
        "slide-up":"slideUp 200ms ease-out",
      },
      keyframes:{
        fadeIn:{ "0%":{opacity:"0"}, "100%":{opacity:"1"} },
        slideUp:{ "0%":{opacity:"0", transform:"translateY(8px)"}, "100%":{opacity:"1", transform:"translateY(0)"} },
      }
    }
  },
  plugins:[]
}
