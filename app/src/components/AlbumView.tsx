import { ArrowUpDownIcon, CheckCheckIcon, ChevronLeftIcon, CircleCheckIcon, ClockIcon, EllipsisIcon, FolderInputIcon, ImagesIcon, ListFilterIcon, PencilIcon, PlusIcon, Trash2Icon, Undo2Icon, XIcon, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { TRASH, type Nav, type Upload } from "../App";
import { MAIN_ALBUM, albumItems, sortItems, type GroupMode, type Item, type SortMode, type Vault } from "../lib/vault";
import { Thumb } from "./Thumb";
import { askConfirm, Glass, Icon, IconButton, Sheet, TextDialog, type SheetItem } from "./ui";

type Filter = "all" | "photos" | "videos" | "favorites";
type Panel = null | "menu" | "sort" | "group" | "filter" | "move" | "rename" | "newAlbum" | "trashMenu";

const SORT_LABEL: Record<SortMode, string> = { added: "Date added", created: "Date created", custom: "Custom" };
const GROUP_LABEL: Record<GroupMode, string> = { none: "None", day: "Day", month: "Month" };
const FILTER_LABEL: Record<Filter, string> = { all: "All items", photos: "Photos", videos: "Videos", favorites: "Favorites" };

interface Props {
  vault: Vault;
  album: string;
  go: (n: Nav) => void;
  openViewer: (ids: string[], index: number) => void;
  onImport: (album: string) => void;
  uploads: Upload[];
  selection: Set<string> | null;
  setSelection: (s: Set<string> | null) => void;
  toast: (msg: string, undo?: () => void) => void;
}

export function AlbumView(props: Props) {
  const { vault, album, go, openViewer, onImport, uploads, selection, setSelection, toast } = props;
  const isTrash = album === TRASH;
  const meta = vault.index.albums.find((a) => a.id === album);
  const sort: SortMode = meta?.sort ?? "added";
  const group: GroupMode = sort === "custom" ? "none" : (meta?.group ?? "none");
  const [panel, setPanel] = useState<Panel>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [pickCover, setPickCover] = useState(false);
  const [busy, setBusy] = useState(false);

  const items: Item[] = useMemo(() => {
    if (isTrash) return vault.index.items.filter((i) => i.trashed).sort((a, b) => b.trashed! - a.trashed!);
    if (!meta) return [];
    return sortItems(albumItems(vault.index, album), meta).filter((i) =>
      filter === "photos"
        ? i.mime.startsWith("image/")
        : filter === "videos"
          ? i.mime.startsWith("video/")
          : filter === "favorites"
            ? i.fav
            : true,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault.version, album, filter]);
  const ids = items.map((i) => i.id);
  const pending = uploads.filter((u) => u.album === album && !u.error);

  const sections = useMemo(() => groupItems(items, group, sort), [items, group, sort]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setSelection(null);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => {
    const next = new Set(selection ?? []);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelection(next);
  };

  const drag = useDragReorder({
    enabled: sort === "custom" && !selection && !pickCover && filter === "all" && !isTrash,
    onLongPress: (id) => setSelection(new Set([id])),
    onDrop: (id, to) => vault.reorder(album, id, to).catch((e) => toast((e as Error).message)),
  });

  const title = isTrash ? "Trash" : (meta?.name ?? "Album");
  const isMain = album === MAIN_ALBUM;
  const liveCount = isTrash ? 0 : albumItems(vault.index, album).length;
  const selected = [...(selection ?? [])];

  const menuItems: SheetItem[] = [
    { icon: CircleCheckIcon, label: "Select", disabled: !items.length, hint: "No photos yet", onSelect: () => (setPanel(null), setSelection(new Set())) },
    { icon: ImagesIcon, label: "Change cover image", disabled: !liveCount, hint: "No photos yet", onSelect: () => (setPanel(null), setPickCover(true)) },
    { icon: PencilIcon, label: "Rename", disabled: isMain, hint: "The main album can't be renamed", onSelect: () => setPanel("rename") },
    { icon: ArrowUpDownIcon, label: "Sort by", value: SORT_LABEL[sort], onSelect: () => setPanel("sort") },
    { icon: ClockIcon, label: "Group by", value: GROUP_LABEL[group], disabled: sort === "custom", hint: "Not available with custom order", onSelect: () => setPanel("group") },
    {
      icon: Trash2Icon,
      label: "Delete album",
      danger: true,
      disabled: isMain || liveCount > 0,
      hint: isMain ? "The main album can't be deleted" : "Move or delete its photos first",
      onSelect: () =>
        run(async () => {
          setPanel(null);
          await vault.deleteAlbum(album);
          go({ screen: "albums" });
        }),
    },
  ];

  return (
    <div className={`screen ${isTrash ? "" : "with-fab"}`}>
      {selection ? (
        <header className="top-bar">
          <Glass>
            <IconButton icon={XIcon} label="Cancel selection" onClick={() => setSelection(null)} />
          </Glass>
          <h1 className="top-title">{selection.size ? `${selection.size} selected` : "Select items"}</h1>
          <Glass>
            <IconButton icon={CheckCheckIcon} label="Select all" onClick={() => setSelection(new Set(ids))} />
          </Glass>
        </header>
      ) : (
        <>
          <header className="top-bar">
            <Glass>
              <IconButton icon={ChevronLeftIcon} label="Back to albums" onClick={() => go({ screen: "albums" })} />
            </Glass>
            <span className="spacer" />
            <Glass>
            {!isTrash && (
              <IconButton
                icon={ListFilterIcon}
                label={`Filter: ${FILTER_LABEL[filter]}`}
                pressed={filter !== "all"}
                onClick={() => setPanel("filter")}
              />
            )}
            <IconButton icon={EllipsisIcon} label="Album options" onClick={() => setPanel(isTrash ? "trashMenu" : "menu")} />
            </Glass>
          </header>
          <h1 className="page-title">{title}</h1>
        </>
      )}

      {pickCover && (
        <div className="banner" role="status">
          <span>Tap a photo to use it as the cover</span>
          <button type="button" className="text-btn accent" onClick={() => setPickCover(false)}>
            Cancel
          </button>
        </div>
      )}

      <main>
        {items.length === 0 && pending.length === 0 ? (
          <div className="empty">
            {isTrash ? (
              <p>Trash is empty. Deleted items stay here for 30 days.</p>
            ) : filter !== "all" ? (
              <p>No {FILTER_LABEL[filter].toLowerCase()} in this album.</p>
            ) : (
              <>
                <p>Keep photos and videos private by adding them here.</p>
                <button type="button" className="btn primary" onClick={() => onImport(album)}>
                  Add photos
                </button>
              </>
            )}
          </div>
        ) : (
          <div ref={drag.gridRef} className="grid-wrap">
            {pending.length > 0 && (
              <div className="grid">
                {pending.map((u, i) => (
                  <button
                    type="button"
                    key={`u${u.id}`}
                    className="cell uploading"
                    aria-label={`${u.name}, ${u.phase === "encrypting" ? "encrypting" : "not backed up yet"}`}
                    onClick={() => {
                      if (!u.item) return toast("Still encrypting. It opens in a moment.");
                      // Pending photos first, then the album, so swiping moves through both.
                      const staged = pending.filter((p) => p.item);
                      openViewer([...staged.map((p) => p.id), ...ids], staged.findIndex((p) => p.id === u.id));
                    }}
                  >
                    <Thumb vault={vault} item={u.item} previewUrl={u.previewUrl} unsynced />
                    <span className="cell-progress" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                  </button>
                ))}
              </div>
            )}
            {sections.map((sec) => (
              <section key={sec.key} aria-label={sec.label || undefined}>
                {sec.label && <h2 className="group-header">{sec.label}</h2>}
                <div className="grid">
                  {sec.items.map((it) => {
                    const index = ids.indexOf(it.id);
                    const isSel = selection?.has(it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        data-index={index}
                        className={`cell ${isSel ? "selected" : ""} ${drag.draggingId === it.id ? "dragging" : ""} ${drag.overIndex === index && drag.draggingId ? "drop-target" : ""}`}
                        aria-pressed={selection ? !!isSel : undefined}
                        aria-label={`${it.mime.startsWith("video/") ? "Video" : "Photo"} ${it.name}${it.fav ? ", favorite" : ""}`}
                        {...drag.bind(it.id, () => !selection && !pickCover && setSelection(new Set([it.id])))}
                        onClick={() => {
                          if (drag.consumeClick()) return;
                          if (pickCover) {
                            setPickCover(false);
                            run(() => vault.setCover(album, it.id)).then(() => toast("Cover updated"));
                          } else if (selection) toggle(it.id);
                          else {
                            const staged = pending.filter((p) => p.item).map((p) => p.id);
                            openViewer([...staged, ...ids], staged.length + index);
                          }
                        }}
                      >
                        <Thumb vault={vault} item={it} showFav />
                        {selection && (
                          <span className={`check ${isSel ? "on" : ""}`} aria-hidden="true">
                            {isSel ? "✓" : ""}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      {selection && (
        <footer className="action-bar glass">
          {isTrash ? (
            <>
              <ActionButton icon={Undo2Icon} label="Restore" disabled={busy || !selected.length} onClick={() => run(() => vault.restore(selected))} />
              <ActionButton
                icon={Trash2Icon}
                label="Delete forever"
                danger
                disabled={busy || !selected.length}
                onClick={async () =>
                  (await askConfirm(`Delete ${selected.length} item${selected.length > 1 ? "s" : ""} forever?`, "This can't be undone.", "Delete forever")) &&
                  run(() => vault.deleteForever(selected))
                }
              />
            </>
          ) : (
            <>
              <ActionButton icon={FolderInputIcon} label="Move" disabled={busy || !selected.length} onClick={() => setPanel("move")} />
              <ActionButton
                icon={Trash2Icon}
                label="Delete"
                danger
                disabled={busy || !selected.length}
                onClick={() =>
                  run(async () => {
                    await vault.trash(selected);
                    toast(`${selected.length} moved to Trash`, () => vault.restore(selected));
                  })
                }
              />
            </>
          )}
        </footer>
      )}

      {!selection && !isTrash && !pickCover && (
        <button type="button" className="fab" aria-label={`Add photos to ${title}`} onClick={() => onImport(album)}>
          <Icon icon={PlusIcon} size={30} />
        </button>
      )}

      {panel === "menu" && <Sheet ariaLabel={`${title} options`} items={menuItems} onClose={() => setPanel(null)} />}
      {panel === "trashMenu" && (
        <Sheet
          title="Trash"
          onClose={() => setPanel(null)}
          items={[
            { icon: CircleCheckIcon, label: "Select", disabled: !items.length, hint: "Trash is empty", onSelect: () => (setPanel(null), setSelection(new Set())) },
            {
              icon: Trash2Icon,
              label: "Empty trash",
              danger: true,
              disabled: !items.length,
              hint: "Trash is empty",
              onSelect: async () => {
                setPanel(null);
                if (await askConfirm("Empty trash?", `${ids.length} item${ids.length > 1 ? "s" : ""} will be deleted forever. This can't be undone.`, "Empty trash"))
                  run(() => vault.deleteForever(ids));
              },
            },
          ]}
        />
      )}
      {panel === "sort" && (
        <Sheet
          title="Sort by"
          onClose={() => setPanel(null)}
          items={(Object.keys(SORT_LABEL) as SortMode[]).map((s) => ({
            label: SORT_LABEL[s],
            checked: sort === s,
            hint: s === "custom" ? undefined : undefined,
            onSelect: () => {
              setPanel(null);
              run(() => vault.setSort(album, s)).then(() => s === "custom" && toast("Touch and hold a photo, then drag to move it"));
            },
          }))}
        />
      )}
      {panel === "group" && (
        <Sheet
          title="Group by"
          onClose={() => setPanel(null)}
          items={(Object.keys(GROUP_LABEL) as GroupMode[]).map((g) => ({
            label: GROUP_LABEL[g],
            checked: group === g,
            onSelect: () => {
              setPanel(null);
              run(() => vault.setGroup(album, g));
            },
          }))}
        />
      )}
      {panel === "filter" && (
        <Sheet
          title="Show"
          onClose={() => setPanel(null)}
          items={(Object.keys(FILTER_LABEL) as Filter[]).map((f) => ({
            label: FILTER_LABEL[f],
            checked: filter === f,
            onSelect: () => {
              setFilter(f);
              setPanel(null);
            },
          }))}
        />
      )}
      {panel === "move" && (
        <Sheet
          title="Move to"
          onClose={() => setPanel(null)}
          items={[
            ...vault.index.albums
              .filter((a) => a.id !== album)
              .map((a) => ({
                label: a.name,
                onSelect: () => {
                  setPanel(null);
                  run(() => vault.move(selected, a.id)).then(() => toast(`Moved to ${a.name}`));
                },
              })),
            { icon: PlusIcon, label: "New album…", onSelect: () => setPanel("newAlbum") },
          ]}
        />
      )}
      {panel === "newAlbum" && (
        <TextDialog
          title="New album"
          confirm="Create and move"
          onClose={() => setPanel(null)}
          onSubmit={(name) => {
            setPanel(null);
            run(async () => vault.move(selected, (await vault.createAlbum(name)).id));
          }}
        />
      )}
      {panel === "rename" && (
        <TextDialog
          title="Rename album"
          initial={title}
          confirm="Rename"
          onClose={() => setPanel(null)}
          onSubmit={(name) => {
            setPanel(null);
            run(() => vault.renameAlbum(album, name));
          }}
        />
      )}
    </div>
  );
}

function ActionButton(p: { icon: LucideIcon; label: string; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`action ${p.danger ? "danger" : ""}`} disabled={p.disabled} onClick={p.onClick}>
      <Icon icon={p.icon} />
      <span>{p.label}</span>
    </button>
  );
}

function groupItems(items: Item[], group: GroupMode, sort: SortMode) {
  if (group === "none") return [{ key: "all", label: "", items }];
  const fmt: Intl.DateTimeFormatOptions =
    group === "day" ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : { month: "long", year: "numeric" };
  const out: { key: string; label: string; items: Item[] }[] = [];
  for (const it of items) {
    const d = new Date(sort === "created" ? it.taken : it.added);
    const key = group === "day" ? d.toDateString() : `${d.getFullYear()}-${d.getMonth()}`;
    let sec = out[out.length - 1];
    if (!sec || sec.key !== key) out.push((sec = { key, label: d.toLocaleDateString(undefined, fmt), items: [] }));
    sec.items.push(it);
  }
  return out;
}

/**
 * Touch-and-hold to start. Without moving, a hold selects the photo; moving
 * after the hold drags it (custom sort only). Stops the page scrolling while
 * a drag is armed.
 */
function useDragReorder(opts: { enabled: boolean; onLongPress: (id: string) => void; onDrop: (id: string, to: number) => void }) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const st = useRef({ timer: 0, armed: false, moved: false, id: "", x: 0, y: 0, swallowClick: false, ghost: null as HTMLElement | null });
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const block = (e: TouchEvent) => st.current.armed && e.cancelable && e.preventDefault();
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  });

  const end = () => {
    const s = st.current;
    clearTimeout(s.timer);
    s.ghost?.remove();
    s.ghost = null;
    s.armed = false;
    setDraggingId(null);
    setOverIndex(null);
  };

  const bind = (id: string, longPress: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      const s = st.current;
      s.id = id;
      s.x = e.clientX;
      s.y = e.clientY;
      s.moved = false;
      s.armed = false;
      s.timer = window.setTimeout(() => {
        s.armed = true;
        navigator.vibrate?.(15);
        if (!optsRef.current.enabled) {
          s.swallowClick = true;
          s.armed = false;
          longPress();
        }
      }, 400);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = st.current;
      const far = Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8;
      if (!s.armed) {
        if (far) clearTimeout(s.timer); // it's a scroll
        return;
      }
      if (!optsRef.current.enabled) return;
      if (!s.moved && far) {
        s.moved = true;
        setDraggingId(s.id);
        const src = (e.currentTarget as HTMLElement).querySelector("img");
        if (src) {
          const g = src.cloneNode() as HTMLElement;
          g.className = "drag-ghost";
          document.body.appendChild(g);
          s.ghost = g;
        }
      }
      if (s.moved) {
        if (s.ghost) s.ghost.style.transform = `translate(${e.clientX - 40}px, ${e.clientY - 40}px)`;
        const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-index]");
        if (under) setOverIndex(Number(under.dataset.index));
      }
    },
    onPointerUp: () => {
      const s = st.current;
      if (s.armed && optsRef.current.enabled) {
        s.swallowClick = true;
        if (s.moved && overIndex !== null) optsRef.current.onDrop(s.id, overIndex);
        else if (!s.moved) optsRef.current.onLongPress(s.id);
      }
      end();
    },
    onPointerCancel: end,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const consumeClick = () => {
    const s = st.current;
    const v = s.swallowClick;
    s.swallowClick = false;
    return v;
  };

  return { gridRef, bind, consumeClick, draggingId, overIndex };
}
