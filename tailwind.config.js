/** @type {import('tailwindcss').Config} */
// PRIVEX design tokens. The neutral (slate), accent (brand) and semantic scales are
// tuned to the hybrid design system; `nav` and `ink` read CSS variables so the
// sidebar and focus panels can switch between hybrid, light and dark modes.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Neutral workspace scale: 50 secondary surface, 200 border, 400 muted, 500 secondary text, 900 primary text.
        slate: { 50: '#F8FAFB', 100: '#F0F3F6', 200: '#E5E9EE', 300: '#CED5DD', 400: '#98A2B3', 500: '#697586', 600: '#4D5A69', 700: '#364352', 800: '#24303C', 900: '#18232D', 950: '#0F171E' },
        // Dark surfaces (dark mode workspace, code blocks).
        navy: { 950: '#0B1116', 900: '#111A22', 850: '#141F29', 800: '#17232E', 700: '#202D3A', 600: '#293642' },
        // Accent: deep teal. 600 primary, 700 hover, 50 soft.
        brand: { 50: '#E6F4F1', 100: '#CBE8E2', 200: '#9DD3C8', 300: '#62B5A8', 400: '#34A091', 500: '#16897D', 600: '#0F766E', 700: '#115E59', 800: '#134E4A', 900: '#12403D' },
        success: { 50: '#EDF7F0', 200: '#B9E2C6', 500: '#22A04F', 600: '#15803D', 700: '#166534', 800: '#14532D' },
        warning: { 50: '#FBF5EA', 200: '#EED9AE', 500: '#D69E2E', 600: '#B7791F', 700: '#975A16' },
        critical: { 50: '#FDF1F1', 200: '#F5C6C6', 500: '#DC4444', 600: '#C93636', 700: '#A62B2B' },
        info: { 50: '#EEF4FE', 200: '#C8D9FB', 400: '#6B9BF5', 500: '#3B76EE', 600: '#2563EB', 700: '#1D4FC4' },
        // Restrained indigo-slate used for "role / simulated / analytics" categories (no purple).
        violet: { 50: '#F0F2F9', 100: '#E3E7F4', 200: '#CBD1EA', 300: '#A6B0D9', 400: '#8390C8', 500: '#5F6CB3', 600: '#4D59A0', 700: '#3F4985', 800: '#333B6B' },
        neutral: { 500: '#697586' },
        canvas: '#F5F7F9',
        nav: { bg: v('nav-bg'), elev: v('nav-elev'), hover: v('nav-hover'), border: v('nav-border'), text: v('nav-text'), muted: v('nav-muted'), active: v('nav-active') },
        ink: { bg: v('ink-bg'), elev: v('ink-elev'), border: v('ink-border'), text: v('ink-text'), muted: v('ink-muted') },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,32,0.04)',
        raise: '0 1px 2px rgba(16,24,32,0.05), 0 4px 12px -4px rgba(16,24,32,0.08)',
        pop: '0 18px 40px -14px rgba(16,24,32,0.24), 0 4px 10px -4px rgba(16,24,32,0.08)',
        btn: '0 1px 2px rgba(16,24,32,0.10), inset 0 1px 0 rgba(255,255,255,0.08)',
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
