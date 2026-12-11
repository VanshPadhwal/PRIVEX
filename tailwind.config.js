/** @type {import('tailwindcss').Config} */
// PRIVEX design tokens — "warm minimalism". Neutrals are warm stone/graphite (`slate`), the
// accent is deep forest (`brand`), the secondary category colour is champagne (`violet`).
// Class names are kept stable so every component picks up the palette from here; `nav` and
// `ink` read CSS variables so the sidebar and focus panels follow the light, hybrid and dark modes.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Warm neutral scale (stone → graphite). 50 porcelain surface, 200 border, 500 secondary text, 900 primary text.
        slate: { 50: '#F7F7F4', 100: '#F0F0EB', 200: '#E6E6DF', 300: '#D3D3CB', 400: '#A1A39A', 500: '#6D7069', 600: '#565952', 700: '#40423D', 800: '#2E2F2B', 900: '#242522', 950: '#171815' },
        // Dark surfaces (dark mode workspace, code blocks): warm graphite, never blue.
        navy: { 950: '#121311', 900: '#191A17', 850: '#1E1F1C', 800: '#232420', 700: '#2D2E2A', 600: '#383934' },
        // Accent: deep forest. 600 primary, 700 hover, 50 pale mint, 200 sage.
        brand: { 50: '#E9F0E9', 100: '#D5E2D5', 200: '#A8B8A3', 300: '#8DAF9B', 400: '#6E9A82', 500: '#3E6B55', 600: '#244B3B', 700: '#1D3E31', 800: '#173227', 900: '#11271E' },
        success: { 50: '#ECF3EC', 200: '#C3D8C4', 500: '#4F8A62', 600: '#3E7351', 700: '#305B40', 800: '#244B3B' },
        warning: { 50: '#F8F1E5', 200: '#E9D4AF', 500: '#C59A55', 600: '#B88A43', 700: '#8C6630' },
        critical: { 50: '#FBEFEE', 200: '#EEC5C1', 500: '#C65D55', 600: '#B04C44', 700: '#8F3C36' },
        info: { 50: '#EEF2F6', 200: '#CDD7E3', 400: '#86A0BE', 500: '#5F7B9C', 600: '#4D6787', 700: '#3E536E' },
        // Champagne: secondary category colour (roles, simulated data, analytics) — warm, never purple.
        violet: { 50: '#F7F2EA', 100: '#F0E7D9', 200: '#E5D7C1', 300: '#D9CBB5', 400: '#BFA785', 500: '#9C8360', 600: '#806A4C', 700: '#66553D', 800: '#4F4230' },
        neutral: { 500: '#6D7069' },
        canvas: '#F7F7F4',
        nav: { accent: v('nav-accent'), bg: v('nav-bg'), elev: v('nav-elev'), hover: v('nav-hover'), border: v('nav-border'), text: v('nav-text'), muted: v('nav-muted'), active: v('nav-active') },
        ink: { bg: v('ink-bg'), elev: v('ink-elev'), border: v('ink-border'), text: v('ink-text'), muted: v('ink-muted') },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
      borderRadius: { card: '16px', field: '10px' },
      boxShadow: {
        // Warm, low-contrast depth: surfaces sit on the page rather than float above it.
        card: '0 1px 2px rgba(36,37,34,0.04), 0 0 0 0.5px rgba(36,37,34,0.03)',
        raise: '0 1px 2px rgba(36,37,34,0.04), 0 10px 24px -12px rgba(36,37,34,0.16)',
        pop: '0 24px 48px -20px rgba(36,37,34,0.28), 0 6px 14px -6px rgba(36,37,34,0.10)',
        btn: '0 1px 2px rgba(36,37,34,0.12), inset 0 1px 0 rgba(255,255,255,0.10)',
        float: '0 18px 40px -22px rgba(36,75,59,0.35)',
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      keyframes: {
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
        slideUp: { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        slideIn: { from: { opacity: '0', transform: 'translateX(16px)' }, to: { opacity: '1', transform: 'translateX(0)' } },
        pop: { from: { opacity: '0', transform: 'translateY(-4px) scale(0.98)' }, to: { opacity: '1', transform: 'translateY(0) scale(1)' } },
        loadbar: { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(200%)' } },
      },
      animation: {
        fadeIn: 'fadeIn .18s cubic-bezier(0.22,1,0.36,1)',
        slideUp: 'slideUp .22s cubic-bezier(0.22,1,0.36,1)',
        slideIn: 'slideIn .22s cubic-bezier(0.22,1,0.36,1)',
        pop: 'pop .16s cubic-bezier(0.22,1,0.36,1)',
        loadbar: 'loadbar 1s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
