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
        bg:"#0F0E0D",
        "bg-2":"#171412",
        surface:"#211A15",
        "surface-2":"#2A221C",
        "surface-3":"#332A20",
        sidebar:"#140F0C",
        accent:"#D4AF37",
        "accent-hover":"#E5C45A",
        "accent-2":"#8B5E3C",
        border:"rgba(212,175,55,0.25)",
        "border-strong":"rgba(212,175,55,0.4)",
        success:"#3FB950",
        warning:"#E3B341",
        danger:"#F85149",
        "text-primary":"#F5F2EB",
        "text-secondary":"#B7AEA2",
        "text-muted":"#7D7368",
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
        card:"0 8px 32px rgba(0,0,0,0.5)",
        "gold-glow":"0 0 24px rgba(212,175,55,0.15)",
        "gold-glow-hover":"0 0 32px rgba(212,175,55,0.25)",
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
