# Design — PJMI Editorial Studio

A locked design system for the PJMI ecosystem (`pjmi.dpdns.org`, `school.pjmi.dpdns.org`, `seating.pjmi.dpdns.org`, `tools.pjmi.dpdns.org`, `competitions.pjmi.dpdns.org`). Every site redesign reads this file before emitting code. Do not regenerate per page — extend or amend this file when the system needs to grow.

## Genre
editorial

## Macrostructure family
- Portal / Main site (`pjmi.dpdns.org`): `Index-First` — minimal editorial masthead + numbered service index + single-line colophon.
- App workbenches (`school`, `seating`, `tools`): `Workbench` — functional studio panels, tabular numeric readouts, crisp hairline framing, zero decorative enrichment.
- Schedule & catalog (`competitions`): `Portfolio Grid` — compact header + segmented status filter + structured schedule cards.

## Theme
- `--color-paper`        `oklch(96.8% 0.011 78)`
- `--color-paper-2`      `oklch(94.2% 0.014 78)`
- `--color-paper-3`      `oklch(90.8% 0.018 76)`
- `--color-surface`      `oklch(98.6% 0.006 80)`
- `--color-ink`          `oklch(19% 0.014 62)`
- `--color-ink-2`        `oklch(32% 0.014 62)`
- `--color-muted`        `oklch(46% 0.013 64)`
- `--color-rule`         `oklch(84% 0.015 76)`
- `--color-rule-strong`  `oklch(68% 0.018 72)`
- `--color-accent`       `oklch(52% 0.165 34)`
- `--color-accent-hover` `oklch(45% 0.165 34)`
- `--color-accent-soft`  `oklch(93.5% 0.028 38)`
- `--color-accent-ink`   `oklch(98.5% 0.006 78)`
- `--color-focus`        `oklch(50% 0.185 34)`

## Typography
- Display: `"Newsreader", "Noto Sans TC", Georgia, serif`, weight `700`, style `normal` (never italic headings)
- Body:    `"Noto Sans TC", -apple-system, BlinkMacSystemFont, sans-serif`, weight `400` / `500`
- Mono / Outlier: `"JetBrains Mono", ui-monospace, "SFMono-Regular", monospace`, weight `400`–`700`, `tabular-nums`
- Display tracking: `-0.025em`
- Type scale anchor: `--text-display: clamp(2rem, 4.2vw, 3.25rem)`

## Spacing
4-point named scale (`--space-3xs` through `--space-3xl`). Values live in `tokens.css`. Pages must use named tokens, never arbitrary pixel sizes.

## Motion
- Easings: `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`, `--ease-in: cubic-bezier(0.64, 0, 0.78, 0)`, `--ease-in-out: cubic-bezier(0.65, 0, 0.35, 1)`
- Reveal pattern: single calm page-load settlement or none on utility workbenches; no scroll-triggered fade loops.
- Reduced-motion fallback: opacity-only, `<= 150ms`.

## Microinteractions stance
- Silent success over celebratory toasts; status banners update inline cleanly.
- Hover states gated via `@media (hover: hover) and (pointer: fine)`.
- Instant `:focus-visible` outline (`outline: 2px solid var(--color-focus); outline-offset: 2px`), never transitioned.
- Tactile press: `transform: scale(0.98)` or `translateY(1px)` on `:active:not(:disabled)`.

## CTA voice
- Primary CTA: solid `--color-accent` fill with `--color-accent-ink` text, `--radius-sm` (`4px`) to `--radius-md` (`8px`), `min-height: 44px`, `white-space: nowrap`.
- Secondary CTA: hairline `--color-rule-strong` border, transparent / `--color-surface` background, `min-height: 44px`.

## Per-page allowances
- App pages & utilities MUST NOT use decorative enrichment (`E1`–`E8`) or spinning geometric placeholders; typography, hierarchy, and hairline structure carry the interface.

## What pages MUST share
- Wordmark / lockup (`PJMI` mono badge + site name).
- Warm linen paper ground + charcoal ink + vermilion accent (`<= 5%` per viewport).
- Newsreader + Noto Sans TC + JetBrains Mono typography.
- Unified 44px form control & button baseline.
- Ft2 single-line colophon footer.

## What pages MAY differ on
- Macrostructure within the declared family (`Index-First`, `Workbench`, `Portfolio Grid`).
- Specialized layouts (20x10 legal letter print sheet, A4 seating chart, 8-tool workbench sidebar).

## Exports

### tokens.css
```css
:root {
  --color-paper:        oklch(96.8% 0.011 78);
  --color-paper-2:      oklch(94.2% 0.014 78);
  --color-paper-3:      oklch(90.8% 0.018 76);
  --color-surface:      oklch(98.6% 0.006 80);
  --color-ink:          oklch(19% 0.014 62);
  --color-ink-2:        oklch(32% 0.014 62);
  --color-muted:        oklch(46% 0.013 64);
  --color-rule:         oklch(84% 0.015 76);
  --color-rule-strong:  oklch(68% 0.018 72);
  --color-accent:       oklch(52% 0.165 34);
  --color-accent-hover: oklch(45% 0.165 34);
  --color-accent-soft:  oklch(93.5% 0.028 38);
  --color-accent-ink:   oklch(98.5% 0.006 78);
  --color-focus:        oklch(50% 0.185 34);

  --font-display: "Newsreader", "Noto Sans TC", Georgia, serif;
  --font-body:    "Noto Sans TC", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-outlier: "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace;

  --space-3xs: 0.125rem;
  --space-2xs: 0.25rem;
  --space-xs:  0.5rem;
  --space-sm:  0.75rem;
  --space-md:  1rem;
  --space-lg:  1.5rem;
  --space-xl:  2.5rem;
  --space-2xl: 4rem;
  --space-3xl: 6rem;

  --text-xs:   0.75rem;
  --text-sm:   0.875rem;
  --text-base: 1rem;
  --text-md:   1.125rem;
  --text-lg:   1.375rem;
  --text-xl:   1.75rem;
  --text-2xl:  2.25rem;

  --ease-out:    cubic-bezier(0.22, 1, 0.36, 1);
  --ease-in:     cubic-bezier(0.64, 0, 0.78, 0);
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
  --dur-micro: 120ms;
  --dur-short: 200ms;
  --dur-long:  360ms;
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --radius-pill: 999px;
}
```

### Tailwind v4 `@theme`
```css
@theme {
  --color-paper:        oklch(96.8% 0.011 78);
  --color-paper-2:      oklch(94.2% 0.014 78);
  --color-paper-3:      oklch(90.8% 0.018 76);
  --color-surface:      oklch(98.6% 0.006 80);
  --color-ink:          oklch(19% 0.014 62);
  --color-ink-2:        oklch(32% 0.014 62);
  --color-muted:        oklch(46% 0.013 64);
  --color-rule:         oklch(84% 0.015 76);
  --color-accent:       oklch(52% 0.165 34);
  --color-focus:        oklch(50% 0.185 34);
  --font-display:       "Newsreader", "Noto Sans TC", Georgia, serif;
  --font-body:          "Noto Sans TC", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-outlier:       "JetBrains Mono", ui-monospace, "SFMono-Regular", monospace;
  --spacing-xs:         0.5rem;
  --spacing-sm:         0.75rem;
  --spacing-md:         1rem;
  --spacing-lg:         1.5rem;
  --spacing-xl:         2.5rem;
  --ease-out:           cubic-bezier(0.22, 1, 0.36, 1);
}
```

### DTCG `tokens.json`
```json
{
  "color": {
    "paper":   { "$value": "oklch(96.8% 0.011 78)", "$type": "color" },
    "surface": { "$value": "oklch(98.6% 0.006 80)", "$type": "color" },
    "ink":     { "$value": "oklch(19% 0.014 62)", "$type": "color" },
    "muted":   { "$value": "oklch(46% 0.013 64)", "$type": "color" },
    "rule":    { "$value": "oklch(84% 0.015 76)", "$type": "color" },
    "accent":  { "$value": "oklch(52% 0.165 34)", "$type": "color" }
  },
  "font": {
    "display": { "$value": "Newsreader, Noto Sans TC, Georgia, serif", "$type": "fontFamily" },
    "body":    { "$value": "Noto Sans TC, sans-serif", "$type": "fontFamily" },
    "outlier": { "$value": "JetBrains Mono, monospace", "$type": "fontFamily" }
  },
  "space": {
    "md": { "$value": "1rem", "$type": "dimension" },
    "lg": { "$value": "1.5rem", "$type": "dimension" }
  }
}
```

### shadcn/ui CSS variables
```css
:root {
  --background:         96.8% 0.011 78;
  --foreground:         19% 0.014 62;
  --card:               98.6% 0.006 80;
  --card-foreground:    19% 0.014 62;
  --primary:            52% 0.165 34;
  --primary-foreground: 98.5% 0.006 78;
  --muted:              94.2% 0.014 78;
  --muted-foreground:   46% 0.013 64;
  --border:             84% 0.015 76;
  --input:              68% 0.018 72;
  --ring:               50% 0.185 34;
  --radius:             4px;
}
```
