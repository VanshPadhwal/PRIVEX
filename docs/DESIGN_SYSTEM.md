# PRIVEX design system: warm minimalism

The interface is designed to be calm, legible and quietly confident. There are few colours, generous space and clear type. Motion only explains a change.

## Where it lives

| Layer | File | What it holds |
|---|---|---|
| Tokens | `tailwind.config.js` | Colour scales, font families, radii (`rounded-card` 16 px, `rounded-field` 10 px), shadows |
| Theme modes | `src/styles/index.css` (`@layer base`) | CSS variables for the sidebar (`nav-*`) and focus panels (`ink-*`) in light, hybrid and dark modes |
| Components | `src/styles/index.css` (`@layer components`) | `.card`, `.btn-*`, `.input`, `.th`/`.td`, `.menu`, `.ink`, `.chip`, `.kbd`, `.skeleton` |
| Primitives | `src/components/common/ui.tsx` | PageHeader, Card, StatCard, Badge, Tabs, Segmented, EmptyState, LoadFailed, Field, Callout |
| Dialogs | `src/components/dialogs/Modal.tsx` | Modal, Drawer, ConfirmDialog (focus trap, Escape, focus restoration) |
| Motion | `src/motion/index.tsx` | Timing tokens, springs, Stagger, Collapse, Popover, Magnetic, Tilt, parallax, skeletons |

Component class names are stable. Pages use `slate-*`, `brand-*` and so on, and the palette is defined once in `tailwind.config.js`.

## Colour

| Role | Token | Value |
|---|---|---|
| Workspace (porcelain) | `canvas`, `slate-50` | `#F7F7F4` |
| Surface | `white` | `#FFFFFF` |
| Border (soft stone) | `slate-200` | `#E6E6DF` |
| Secondary text (muted graphite) | `slate-500` | `#6D7069` |
| Primary text (graphite) | `slate-900` | `#242522` |
| Accent (deep forest) | `brand-600` | `#244B3B` |
| Sage / pale mint | `brand-200` / `brand-50` | `#A8B8A3` / `#E9F0E9` |
| Champagne (secondary category) | `violet-300` | `#D9CBB5` |
| Critical | `critical-500` | `#C65D55` |
| Warning | `warning-600` | `#B88A43` |
| Success / info | `success-600` / `info-600` | muted green / muted slate blue |

Rules:
- **Forest is for meaning.** Use it for primary actions, the active state, links and the focus-panel surface, never as decoration.
- **Neutrals are warm.** There are no blue-greys anywhere, including dark mode, which uses warm graphite (`navy-*` tokens).
- **Semantic colours appear only with meaning:** severity, status, validation.
- **Engine badges keep their product colours** (PostgreSQL, Oracle, …), because they identify the engine.

**Theme modes** (Settings → Appearance; stored per browser):
- **Light (default):** a light stone sidebar with a white active pill, and deep-forest focus panels.
- **Hybrid:** a graphite sidebar.
- **Dark:** warm graphite throughout, with dark-forest focus panels.

## Typography

- **Typeface:** Inter Variable, self-hosted (`@fontsource-variable/inter`, SIL OFL 1.1). Each script is a separate subset that the browser downloads only when needed. If it isn't available, the system UI font is used. There are no third-party requests, which the Content-Security-Policy (`font-src 'self'`) requires.
- **Page title:** 26/30 px, semibold, −0.028 em tracking. The eyebrow above it is 12.5 px forest, in sentence case.
- **Text sizes:** card titles are 15 px semibold, body text 13.5–14 px, labels and metadata 12–12.5 px in muted graphite.
- **Case:** sentence case everywhere. Uppercase is kept only for the wordmark and for privilege chips such as `SELECT`.
- **Numbers:** tabular figures in tables, counters and metadata.

## Shape and depth

- **Radii:** cards 16 px, dialogs 20 px, fields 10 px. Buttons, badges, tabs and the search field are pills.
- **Shadows:** warm and low-contrast (`shadow-card`, `shadow-raise`, `shadow-pop`, `shadow-float`). Surfaces sit on the page rather than float.
- **Overlays:** menus and toasts are translucent with a backdrop blur, and so is the top bar. Nothing else uses glass.

## Motion

The motion system lives in `src/motion` and uses the existing `motion` library; no other animation library is used.

| Interaction | Behaviour |
|---|---|
| Page change | Fade with an 8 px rise, 320 ms, decelerating |
| Sidebar active pill, tabs | Shared-layout pill that glides on a soft spring (`SPRING_SOFT`) |
| Buttons | 1 px lift and a softer shadow on hover; settles and scales to 98 % on press |
| Cards (clickable) | Gentle lift and shadow (`card-hover`); the stat-card icon rises slightly |
| Dialogs, drawers, toasts | Spring entrance (y + scale), quick ease-in exit, backdrop fade |
| Lists and dashboards | Staggered entrance; counters animate to their value; charts draw in |
| Loading | Shaped skeletons with a slow pulse |

**Depth ("anti-gravity") effects** are deliberately few and are used on mouse and trackpad only:
- **Magnetic:** the sign-in button and the dashboard's Request access lean a few pixels toward the pointer.
- **Tilt:** the dashboard's security panel tilts up to 2° toward the pointer.
- **Parallax:** on the sign-in page, the background grid and feature tiles move at different depths.
- **Floating:** the sign-in feature tiles and empty-state icons drift by 3 px.

**Reduced motion:** with `prefers-reduced-motion`, `MotionConfig reducedMotion="user"` and the CSS guard turn every animation into an instant change. Floating stops, and Magnetic, Tilt and parallax render static. The interface stays fully usable. This was verified with an emulated preference.

## Accessibility

- **Focus:** a visible ring on every interactive element (2 px forest with a canvas-coloured offset).
- **Dialogs:** they trap focus, close on Escape and return focus to whatever opened them. On phones the closed navigation drawer is `inert`.
- **Labels:** every filter and search field has an accessible label.
- **Contrast:** small muted text on light surfaces uses `#6D7069`.
- **No hover-only actions:** hover adds feedback but never hides an action.
