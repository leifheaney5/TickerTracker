# Ticker Tracker — Brand & Visual Identity System

> Status: design system doc for the Signal Intelligence track (2026-06-28).
> This is a **naming and refinement** of the dark system that already ships —
> not a rebrand. Every color cited is a real token from
> `frontend/src/theme/tokens.ts`. The new element is the **Pulse** motif.
>
> Honesty rule (non-negotiable): Pulse is **"a transparent summary of public
> signals."** It is never advice, never "AI prediction," never a proprietary
> ML model. Brand language must map to shipped behavior.

---

## 1. Brand essence & voice

**Essence.** Ticker Tracker is the calm, dark-native place to see the stocks and
crypto you actually care about — and, now, to understand *what changed and what it
means* through one honest score you can see the math behind.

**Positioning line (internal):** *Every other tracker shows you the market. Ticker
Tracker tells you what changed — in one honest score you can see the math behind.*

**Tagline / mark sign-off:** **"Signal, not noise."**

**Voice principles**
- **Calm over loud.** Restrained, confident, dark-native. No exclamation storms.
- **Signal over noise.** Say the one thing that matters; cut the rest.
- **Honest by construction.** We show the components behind every number. If a
  signal is a headline heuristic, we say so. We never imply certainty we don't have.
- **No hype, no emoji spam.** At most a single, purposeful glyph. Never "🚀📈🔥".
- **Plain-spoken finance.** "Reporting in 2 days," not "imminent earnings catalyst."

**Words we use:** signal, transparent, what changed, the math behind it, summary,
band, trend, public signals.
**Words we avoid:** prediction, guaranteed, AI says, buy/sell (as advice), alpha,
moonshot, to-the-moon, secret, proprietary model.

---

## 2. The Pulse motif (signature brand element)

**Pulse** is the headline metric and the visual heart of the brand: a single
**0–100 score per ticker** with a labeled **band** and an always-available
**"Why" breakdown** (each component + its raw value). It is computed only from real
inputs the app already fetches (price/OHLC → RSI/MACD/trend, 52-week position,
analyst consensus + target distance, news-headline sentiment; crypto substitutes
Fear & Greed + BTC dominance). See `docs/strategy/2026-06-28-moat-signal-intelligence.md` §2.3 / §4.

### 2.1 The Pulse dial — visual language
A **270° gauge arc** (gap at the bottom), low on the lower-left, high on the
lower-right, with a needle and a large numeral in the well. Reference asset:
`frontend/public/brand/pulse-dial.svg`.

- **Arc track:** `--line2` (`rgba(255,255,255,.12)`) — quiet, recessive.
- **Four bands**, each a 25-point quarter of the arc, on a deliberate
  **cool → warm → energized** gradient (not a red→green "sell→buy" axis):

| Band | Range | Token | Hex | Meaning (honest framing) |
|---|---|---|---|---|
| **Cooling** | 0–25 | compare-blue `COMPARE_COLORS[0]` | `#4f8cff` | signals quiet / weakening |
| **Neutral** | 26–50 | `--tx2` | `#9aa1ab` | mixed / balanced signals |
| **Building** | 51–75 | `--warn` | `#ffb347` | signals strengthening |
| **Hot** | 76–100 | `--accent` / `--up` | `#3ddc84` | signals strongly aligned |

- **Needle + hub:** `--tx` (`#e9ebee`) on a `--card` (`#14171c`) hub.
- **Value dot** on the arc takes the **active band's color**.
- **Numeral:** Sora 800, `--tx`. **Band label:** Sora 700, the active band color,
  uppercase, +2.5 letter-spacing. **Caption:** JetBrains Mono, `--tx2`.

**Why these tokens.** The dial reuses the exact palette the app already renders, so
it sits natively on any card with no new theme work. Critically, **`--down`
(`#ff5d73`) is intentionally NOT a band color** — a red band would read as "sell,"
which would violate the honesty rule. The bands describe the *state of the signals*,
not a recommendation.

### 2.2 Reduced forms
- **Inline chip** (tables, watchlist rows): a small pill — `Pulse 72` with a 6px dot
  in the band color, text `--tx`, background `--cardHi` (`#1a1e25`).
- **Sparkline** (signal history): a 1.5px polyline in the *current* band color over a
  `--line` baseline; this is the F3 "trending up 5 days" surface.

---

## 3. Color system

The dark palette comes from `frontend/src/theme/tokens.ts` (`COLORS`).

### 3.1 Surfaces (dark, canonical)
| Token | Hex | Role |
|---|---|---|
| `--bg` | `#0b1016` | app background and install theme |
| `--panel` | `#0f1115` | panels / rails |
| `--card` | `#14171c` | cards, the icon tile |
| `--cardHi` | `#1a1e25` | raised/hover card, chips |
| `--line` | `rgba(255,255,255,.07)` | hairline dividers |
| `--line2` | `rgba(255,255,255,.12)` | stronger borders, dial track |

### 3.2 Text
| Token | Hex | Role |
|---|---|---|
| `--tx` | `#e9ebee` | primary text, numerals, needle |
| `--tx2` | `#9aa1ab` | secondary / captions / Neutral band |
| `--tx3` | `#7a8290` | tertiary text and chart ticks |

### 3.3 Semantic & signal
| Token | Hex | Role |
|---|---|---|
| `--accent` | `#9aa7ff` | primary actions, selection, and keyboard focus |
| `--up` | `#3ddc84` | gains, rising candles, **Hot** band |
| `--down` | `#ff5d73` | losses — **excluded from Pulse bands** |
| `--warn` | `#ffb347` | warnings, **Building** band |
| `--warn2` | `#ff9f43` | warning hover/emphasis |
| `--accentInk` | `#141c27` | text on periwinkle controls |
| `--danger` | `#f6a4cf` | errors and destructive actions |
| `--chartSeries` | `#dce6f7` | primary price and comparison line |
| `COMPARE_COLORS[0]` | `#4f8cff` | chart overlay blue, **Cooling** band |

Use a checkmark and a label for confirmations. Use signed percentages for market moves.

---

## 4. Typography

Two families already loaded in `frontend/src/index.css` — no new fonts.

- **Display / UI — Sora** (`FONT_SANS`, weights 400–800).
- **Numeric / data — JetBrains Mono** (`FONT_MONO`, 400–700) for prices, scores in
  context, tickers, captions, code-like labels.

| Style | Family / weight | Use |
|---|---|---|
| Pulse numeral | Sora 800, ~56px | the dial score |
| Display / H1 | Sora 800, -0.5 tracking | hero, wordmark |
| Section head | Sora 700, ~18–22px | panel titles |
| Body | Sora 400–500, ~14–15px | prose, descriptions |
| Band label | Sora 700, uppercase, +2.5 tracking | the band name |
| Data / ticker | JetBrains Mono 500–600 | prices, symbols, %chg |
| Eyebrow / sign-off | JetBrains Mono, uppercase, +3 tracking | "SIGNAL, NOT NOISE" |

Rules: tickers and any number that must align are **always mono**; never set body
prose in mono; band labels always carry the band color.

---

## 5. Logo & app icon

The approved artwork pairs the green and red candlestick-shaped Ts with the
TickerTracker wordmark. Use the horizontal lockup on dark site chrome, the
standalone mark on compact headers, and the wordmark in the footer. The light
exports are available for light backgrounds. Use the WebP images where
supported, with the corresponding PNG as a fallback.

---

## 6. Social previews

The site uses the provided 1200 × 630 banner as its primary link image. The
1080 × 1080 image is available for square placements. Watchlist image exports
use the dark lockup.

---

## 7. Honesty checklist (apply to every brand surface)
- [ ] Does any claim imply prediction, certainty, or advice? → rewrite.
- [ ] Is Pulse described as "a transparent summary of public signals"? → required.
- [ ] If sentiment is shown, is it labeled as **headline-based**? → required.
- [ ] Is `--down` red used as a Pulse band or "sell" cue? → remove.
- [ ] Could a reasonable user think we have data we don't (options, insider, social)?
      → cut it. Only signals from the real inventory (strategy doc §3) may appear.

---

## 8. Asset index
| Asset | Path |
|---|---|
| Brand guide (this doc) | `docs/brand/brand-guide.md` |
| Header lockups | `frontend/public/logo-dark.*`, `logo-light.*` |
| Wordmark and standalone mark | `frontend/public/wordmark-dark.*`, `wordmark-light.*`, `brand-mark.*` |
| Link previews | `frontend/public/og-image.png`, `social-square.png` |
| Browser and install icons | `frontend/public/favicon.ico`, `favicon-*x*.png`, `apple-touch-icon.png`, `icon-*.png` |
| High-resolution app artwork | `frontend/public/app-icon-1024.png`, `ios-app-icon-1024.png` |
| Pulse dial demo | `frontend/public/brand/pulse-dial.svg` |
| Token source of truth | `frontend/src/theme/tokens.ts` |
