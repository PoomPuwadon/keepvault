# Design review: KeepSafe reference → KeepVault

Method: [apple-design-skill](https://github.com/dickwu/apple-design-skill). It loads Apple's HIG pages: accessibility, layout, typography, color, designing-for-ios, tab-bars, toolbars, action-sheets, collections, dark-mode, branding, menus, buttons and gestures.

**Platform:** one React codebase. It ships as a native Android app (Capacitor) and as an iOS home-screen PWA. Apple's conventions apply fully only on iOS. On Android the principles and foundations apply.

**Artifact:** 5 phone screenshots (JPEG). The contrast figures below come from colors sampled in those screenshots, so they are estimates. The final token values are computed exactly.

## Summary

Rating: **Good**. The design's job is to make a private camera roll that feels like a normal gallery. It's remembered by its signature: a lock screen split in two, black above and a blue panel below with layered waves. It does what Apple advises, using its one blue only for the primary action (＋) and the lock.

There are no Critical findings in the reference itself. The pattern-only unlock would become Critical, but our design avoids it (see below). There are three High findings.

## Improvements

- **High: pattern dots are low-contrast.**
  - **What:** white dots on #45A5FF come to about 2.6:1.
  - **Why:** `accessibility.md › Vision` sets 3:1 as the minimum contrast for graphics and bold text.
  - **Fix:** use the accent #2F8FEF instead, which gives white **3.34:1**. The color shift is barely visible, and it keeps us off KeepSafe's exact brand color.
- **High: unlocking is gesture-only.**
  - **What:** the pattern can't be drawn with a screen reader or Switch Control.
  - **Why:** `accessibility.md › Mobility` says to *"Offer alternatives to gestures… onscreen ways to achieve the same"*.
  - **Fix:** the PIN is an equal alternative. Both can be set at once, and the lock screen's ⋮ menu switches between them.
- **High: icon-only buttons have no labels.**
  - **What:** ☰, 🌐, the cloud, ⋮ and the viewer actions show no text.
  - **Why:** `tab-bars.md` says *"Include tab labels"*, and `accessibility.md › Vision` requires describing the interface for VoiceOver.
  - **Fix:** keep the look exactly as the reference, but give every icon button an `aria-label` and a tooltip.
- **Medium: the ＋ button hides the last row.**
  - **What:** in the album grid, the floating ＋ covers photos at the bottom.
  - **Why:** `collections.md` says *"Make it easy to choose an item"*.
  - **Fix:** add bottom padding to the grid equal to the bar height, the button and the safe area.
- **Medium: delete has no undo.**
  - **What:** deleting a photo in the viewer gives no way back on that screen.
  - **Why:** the skill's Lens 4 says *"Destructive, irreversible actions get a warning… Undo covers the rest."* Moving a photo to Trash is reversible.
  - **Fix:** show an "Undo" snackbar for 5 s instead of a confirm dialog.
- **Medium: the bottom sheet has no clear way out.**
  - **What:** there's no grabber and no Cancel.
  - **Why:** `action-sheets.md` says to provide a Cancel button at the bottom.
  - **Fix:** add a grabber, close on tap outside or swipe down, and keep the system Back button working on Android.
- **Medium: unavailable menu items need to explain themselves.**
  - **What:** greyed-out items like "Delete album" don't say why.
  - **Why:** `menus.md › Labels` says *"Show people when a menu item is unavailable"*.
  - **Fix:** keep them dimmed and add a reason line, such as "Main album can't be deleted" or "Move or delete its photos first".
- **Low: menu capitalization.**
  - **What:** the menu uses sentence case ("Change cover image"), which is Material style. Apple uses title-style.
  - **Why:** `menus.md` prefers title-style, but the skill rates *mixed* conventions as the actual finding.
  - **Fix:** use sentence case everywhere, on both platforms, consistently.

## Craft notes

- **Point of view:** the split lock screen is the single signature element. Everything else is a quiet utility, which is right for a gallery. Branding should give way to the photos (`branding.md › Ensure branding always defers to content`).
- **Template check:** near-black plus a single accent is close to a common generated look. Here it's justified twice. The reference product uses it, and `dark-mode.md` allows a dark-only interface for apps built around media viewing.
- **Remove one accessory:** a cloud badge on every photo adds noise. We show it only on photos *not yet* backed up, as the user asked, so a fully backed-up vault has no badges at all.

## What works (keep)

- A large title that names where you are ("Albums", "Main Album").
- Album covers with names only. Counts would just add clutter.
- One accent color, used for the primary action (＋) and the lock.
- A dense 4-column photo grid with thin gaps. `collections.md` recommends a standard grid.
- Viewer actions are at the bottom, where a thumb reaches them (`designing-for-ios.md`, best practices on reach).

## Token plan

| Token | Hex | Role | Contrast |
| --- | --- | --- | --- |
| `--bg` | #121212 | screen background | white text on it: 18.7:1 |
| `--surface` | #2C2C2C | sheets and bars | white text: 14.0:1 · `--text-2`: 5.2:1 |
| `--text` | #FFFFFF | primary text | — |
| `--text-2` | #9E9E9E | secondary text | on `--bg`: 7.0:1 |
| `--accent` | #2F8FEF | lock panel, ＋ button, selection | white on it: 3.34:1 (graphics and bold text) |
| `--danger` | #FF6B6B | destructive actions | on `--surface`: 5.0:1 · on `--bg`: 6.8:1 |

- **Type:** the system font stack. Every size is in rem, so system text size scales the whole interface. On iOS the root uses `-apple-system-body` so Dynamic Type applies.
  - Large title: 2.125rem (34 pt), Regular.
  - Body and menu items: 1.0625rem (17 pt).
  - Subhead: 0.9375rem (15 pt).
  - Caption: 0.75rem (12 pt). Nothing goes below 11 pt.
- **Icon buttons:** 48×48 px. That meets Material's 48 dp and exceeds Apple's 44 pt.
- **Motion:** one moment only. On unlock the blue panel slides away. It's turned off when the system's Reduce Motion setting is on.

## Layout (compact width)

```
LOCK                     ALBUMS                    ALBUM
┌──────────────────┐     ┌──────────────────┐      ┌──────────────────┐
│               ⋮  │     │ Albums     ☁•  ⊞ │      │ ←          ⏷   ⋮ │
│                  │     │ ┌─────┐ ┌─────┐  │      │ Main Album       │
│    KeepVault     │     │ │     │ │     │  │      │ ▢▢▢▢             │
│▁▂▃▄▅▆▇ waves ▇▆▅▄│     │ └─────┘ └─────┘  │      │ ▢▢▢▢  (⊘ = not   │
│   ●    ●    ●    │     │ Main     C       │      │ ▢▢▢▢   backed up)│
│   ●    ●    ●    │     │                  │      │                  │
│   ●    ●    ●    │     ├──────────────────┤      │       (＋)       │
│                  │     │  ☰    (＋)    🌐  │      └──────────────────┘
└──────────────────┘     └──────────────────┘
```

At regular width (tablet), the album grid widens to 3 or 4 columns of covers and the photo grid to 6 or more columns. Controls and functions stay the same (`layout.md › Keep functionality the same as size classes change`).

---

# Redesign v2: KeepVault's own look, same button positions (2026-10-21)

This is the skill's design improvement mode. The constraint is that every control stays where the KeepSafe copy put it. Only appearance, material and motion change.

## 1. Grounded in the subject

The product is a private vault for your camera roll. Its own vocabulary is a **bank-vault door**: a heavy round door, machined concentric rings, a combination dial with tick marks, and bolts that slide home. A KeepSafe-style split wave belongs to someone else's brand. The vault door belongs to this product.

## 2. Tokens

The interface stays dark-only (`dark-mode.md › In rare cases, consider using only a dark appearance`, for immersive media viewing). The values mirror Apple's dark semantic roles. HIG says not to hard-code system colors in native apps, but a web app has to define them as tokens.

| Token | Value | Role | Contrast |
| --- | --- | --- | --- |
| `--bg` | #000000 | screen background (true black, kind to OLED) | — |
| `--bg-2` | #1C1C1E | grouped rows, cards | — |
| `--bg-3` | #2C2C2E | elevated surfaces, keys | — |
| `--label` | #FFFFFF | primary text | 21:1 on bg, 17.0:1 on bg-2 |
| `--label-2` | rgba(235,235,245,.6) | secondary text | 6.4:1 on bg · 5.9:1 on bg-2 · 5.3:1 on bg-3 |
| `--label-3` | rgba(235,235,245,.3) | disabled and placeholders only | 2.5:1 (exempt) |
| `--accent` | #0A84FF | the ＋ button, selection, toggles, links | 5.8:1 on bg · 4.7:1 on bg-2 · white on it: 3.7:1 (icons, bold) |
| `--danger` | #FF453A | destructive actions | 6.2:1 on bg · 5.0:1 on bg-2 |

**Type:** the system font. That's SF Pro on iPhone and Roboto on Android, and it carries every control and all text. The only branded type is the wordmark, set in `ui-rounded` (SF Pro Rounded), which echoes the dial.

| Style | Size | Weight | Use |
| --- | --- | --- | --- |
| Large title | 2.125rem (34 pt) | Bold | "Albums", album name, "Settings" |
| Headline | 1.0625rem (17 pt) | Semibold | dialog titles |
| Body | 1.0625rem (17 pt) | Regular | rows, menu items |
| Subhead | 0.9375rem (15 pt) | Regular | album names, values |
| Footnote | 0.8125rem (13 pt) | Regular | section headers, hints |
| Caption | 0.75rem (12 pt) | Medium | video duration |

**Icons:** Lucide line icons, 1.75 px stroke, weight-matched to the text. Apple's SF Symbols license doesn't allow use on Android or the web. Each glyph is the familiar one for its action (`buttons.md › Content`): share-box for Export, gear for Settings, chevron-left for Back, ellipsis for More.

## 3. Material (functional layer only)

Glass appears only on floating controls: top-bar button groups, the bottom bar, the viewer toolbars and sheets. It never appears on content (`liquid-glass.md` checklist items 1 and 2).

- **Glass variants:**
  - **Regular glass** is used for bars over the grid, sheets and dialogs: blur 24 px, saturation ×1.4, a 65% fill and a hairline highlight.
  - **Clear glass** is used over photos and video in the viewer: blur 12 px, with a 35% dimming layer (the guide's number).
- **Android uses opaque bars** (#2C2C2E). The guide says Android's design language doesn't use glass and that blur is costly there. This is the cross-platform rule to "decide per component, and say which".
- **Fallbacks:**
  - `prefers-reduced-transparency` switches to opaque fills.
  - `prefers-contrast: more` switches to 1 px borders at 40% white.
- **Scroll edge:** top bars fade the content beneath them instead of painting a solid bar (`layout.md › Differentiate controls from content`).

## 4. Layout (unchanged positions)

```
LOCK                      ALBUMS                     VIEWER
┌───────────────────┐     ┌───────────────────┐      ┌───────────────────┐
│                (…)│     │ Albums     (☁ ⊞)  │      │ (‹)        (↺ …)  │
│     KeepVault     │     │ ┌─────┐ ┌─────┐   │      │                   │
│ ╭───────────────╮ │     │ │     │ │     │   │      │      photo        │
│╭┤ ◯  ·  ·  ·  ◯ ├╮│     │ └─────┘ └─────┘   │      │                   │
││  ·    ·    ·   ││     │ Main     Trip     │      │                   │
││  ·    ·    ·   ││     │                   │      │                   │
││  ·    ·    ·   ││     │ (⚙︎)   (＋)        │      │ ( ⇪    ♡    🗑 )  │
└┴────────────────┴┘     └───────────────────┘      └───────────────────┘
 vault door: rings + dial ticks                      one clear-glass capsule
```

## 5. Signature

**The vault door lock.** The blue panel becomes a door: concentric machined rings centered on the pattern grid, dial ticks around the outer ring, and bolt-like dots. It's the one bold element. Everything after unlock is a quiet gallery, because branding should give way to content (`branding.md`).

## 6. Motion

One orchestrated moment: on unlock, the rings turn 60° and the door drops away (300 ms). It can be skipped by tapping, and it's off when Reduce Motion is on (`motion.md › Make motion optional`, `› Let people cancel motion`). Nothing animates on frequent interactions beyond a press state.

## 7. Critique of the plan

- **Would this plan fit any app?**
  - **What would be generic:** near-black with a blue accent. That's the second template the skill names.
  - **Why this isn't:** the identity doesn't live in that palette. It lives in the vault-door lock, which only makes sense for a vault.
  - **What changed in this pass:** I dropped a brass/gold accent I'd considered. It would have repeated the door idea on every control and broken the one-accent budget (`liquid-glass.md › Color budget`).
- **Remove one accessory:** I dropped the visible count on album covers, which keeps the reference's name-only tiles. I also dropped the sheet titles on menus where the button already says what the menu is.
- **Quality floor:**
  - Every target is at least 44 pt.
  - Sizes are in rem, and iOS Dynamic Type applies.
  - Reduce Motion, reduce transparency and increased contrast are all handled.
  - Keyboard focus is visible.
  - Layouts work down to 320 px.

## Lock-on-leave fix

"Immediately" now locks whenever the app loses focus, including switching windows on desktop and pulling down Control Center or the notification shade. Before, it only locked when the page became hidden. The file picker, the share sheet and fullscreen video playback are exempt, so they don't lock you out mid-task.


## Revision (2026-10-21): plain passcode lock

You rejected the vault-door lock. The lock screen is now the plain iOS passcode style: all black, with a 22 pt semibold "KeepVault" title and a 15 pt prompt ("Draw pattern" or "Enter PIN"). The pattern dots are white, and the PIN pad uses round frosted keys. Unlocking is a plain 200 ms fade, turned off by Reduce Motion.

The dots and keys stay at the same positions (rows at 453/546/639 px, columns at 94/188/281 px on a 375×812 screen).

This leaves the design without a signature element. The skill says a deliberately quiet utility can be the right answer. For a vault, a lock screen that gives nothing away is arguably exactly that.
