# KeepSafe-style redesign — agreed spec (2026-10-21)

Copy KeepSafe's layout and feel. Do not copy its name or logo; the lock screen shows "KeepVault".

## Lock screen
- Same layout as KeepSafe: black top half with the logo, blue bottom half with layered diagonal waves, unlock control in the blue area, ⋮ menu top-right.
- Unlock with a 3×3 pattern **or** a PIN, chosen at setup. Both use the same placement as KeepSafe's pattern grid.
- The ⋮ menu switches between PIN and pattern.

## Storage and backup
- Photos are stored encrypted on the phone first, then backed up to R2 (local-first).
- Backup runs automatically on any network. Android also uploads in the background; iOS only while the app is open.
- A photo that isn't backed up yet shows a crossed-out cloud badge on its grid thumbnail. Backed-up photos have no badge.
- The cloud icon on the Albums page shows a red dot while anything is still pending.
- Android: after an import, offer to delete the originals from the gallery (the system asks you to confirm).

## Albums page
- Large "Albums" title, then the cloud icon and a new-album (folder ＋) icon.
- Album covers in 2 columns, rounded, name only.
- Bottom bar with ☰ on the left, a raised ＋ in the center and 🌐 on the right.
  - ☰ opens Settings.
  - 🌐 opens the private browser. It's hidden on iOS.
- Albums stay in creation order (no custom ordering).

## Album page
- ← back on the left; filter and ⋮ on the right. Large album title below.
- 4-column grid with no gaps. Raised ＋ in the center.
- ⋮ menu items:
  - Select
  - Change cover image
  - Rename album (greyed out for Main Album)
  - Sort by: Date added / Date created / Custom (drag to rearrange)
  - Group by: None / Day / Month
  - Delete album (greyed out for Main Album, and only works when the album is empty)

## Viewer
- Top bar: ← back on the left, rotate and ⋮ on the right. No Edit button.
- Bottom bar: export, ♥ favorite and delete, spaced exactly like KeepSafe.
