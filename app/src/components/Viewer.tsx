import { ChevronLeftIcon, EllipsisIcon, FolderInputIcon, HeartIcon, ImagesIcon, InfoIcon, RotateCcwIcon, ShareIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBytes } from "../lib/media";
import { resumeAutoLock, suspendAutoLock } from "../lib/privacy";
import type { Item, Vault } from "../lib/vault";
import { askConfirm, Glass, IconButton, Sheet } from "./ui";
import { ExportSheet } from "./ExportSheet";
import { ZoomStage } from "./ZoomStage";

interface Props {
  /** Photos staged on this device but not in the index yet (they open from local ciphertext). */
  pendingItems?: Item[];
  vault: Vault;
  ids: string[];
  start: number;
  onClose: () => void;
  toast: (msg: string, undo?: () => void) => void;
}

export function Viewer({ vault, ids: initialIds, start, onClose, toast, pendingItems }: Props) {
  const [ids, setIds] = useState(initialIds);
  const [index, setIndex] = useState(start);
  const [url, setUrl] = useState<string | null>(null);
  const [thumb, setThumb] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "menu" | "info" | "move" | "export">(null);
  const blobRef = useRef<Blob | null>(null);
  const [nat, setNat] = useState({ w: 0, h: 0 });

  const indexed = vault.index.items.find((i) => i.id === ids[index]);
  const item = indexed ?? pendingItems?.find((i) => i.id === ids[index]);
  const isPending = !indexed && !!item;

  useEffect(() => {
    if (!item) return;
    const ac = new AbortController();
    let objectUrl: string | null = null;
    setUrl(null);
    setNat({ w: 0, h: 0 });
    setError("");
    setProgress(0);
    blobRef.current = null;
    vault.thumbUrl(item).then((t) => !ac.signal.aborted && setThumb(t));
    vault
      .fileBlob(item, setProgress, ac.signal)
      .then((blob) => {
        if (ac.signal.aborted) return;
        blobRef.current = blob;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        // Warm the neighbours so swiping is instant.
        const at = ids.indexOf(item.id);
        const near = (d: number) => {
          const id = ids[at + d];
          return vault.index.items.find((i) => i.id === id) ?? pendingItems?.find((i) => i.id === id);
        };
        vault.prefetch(near(1));
        vault.prefetch(near(-1));
      })
      .catch((e) => !ac.signal.aborted && setError((e as Error).message));
    return () => {
      ac.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ids.length) onClose();
  }, [ids, onClose]);

  // Fullscreen video (iOS hands it to the system player) shouldn't count as leaving the app.
  useEffect(() => {
    const begin = () => suspendAutoLock(6 * 60 * 60 * 1000);
    const end = () => resumeAutoLock();
    const onFs = () => (document.fullscreenElement ? begin() : end());
    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("webkitbeginfullscreen", begin, true);
    document.addEventListener("webkitendfullscreen", end, true);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("webkitbeginfullscreen", begin, true);
      document.removeEventListener("webkitendfullscreen", end, true);
      end();
    };
  }, []);

  const step = (d: number) => setIndex((i) => Math.min(ids.length - 1, Math.max(0, i + d)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (panel) return;
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!item) return null;
  const isVideo = item.mime.startsWith("video/");
  const isImage = item.mime.startsWith("image/");
  const isTrashed = !!item.trashed;
  const rot = item.rot ?? 0;
  const sideways = rot % 180 !== 0;

  const removeCurrent = () => {
    const next = ids.filter((_, i) => i !== index);
    setIds(next);
    setIndex((i) => Math.min(i, next.length - 1));
  };

  const doDelete = async () => {
    const id = item.id;
    try {
      if (isPending) {
        const ok = await askConfirm(
          "Remove this item?",
          "It isn't backed up yet, so this removes it from KeepVault completely. The original on your phone isn't affected.",
          "Remove",
        );
        if (!ok) return;
        await vault.cancelPending(id);
        toast("Removed");
        return removeCurrent();
      }
      if (isTrashed) {
        await vault.restore([id]);
        toast("Restored");
      } else {
        await vault.trash([id]);
        toast("Moved to Trash", () => vault.restore([id]));
      }
      removeCurrent();
    } catch (e) {
      toast((e as Error).message);
    }
  };


  const mediaStyle = rot
    ? { transform: `rotate(${rot}deg)`, ...(sideways ? { width: "100dvh", height: "100vw" } : {}) }
    : undefined;

  return (
    <div
      className="viewer"
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
    >
      <ZoomStage
        natW={url && isImage ? nat.w : 0}
        natH={url && isImage ? nat.h : 0}
        sideways={sideways}
        zoomable={isImage}
        resetKey={`${item.id}:${rot}`}
        onTap={() => !isVideo && setChrome((c) => !c)}
        onSwipe={step}
        onDismiss={onClose}
      >
        {url && isImage && (
          <img
            src={url}
            alt={item.name}
            draggable={false}
            style={mediaStyle}
            onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          />
        )}
        {url && isVideo && <video src={url} controls autoPlay playsInline style={mediaStyle} />}
        {url && !isImage && !isVideo && (
          <div className="viewer-file">
            <p>{item.name}</p>
            <p className="muted">{formatBytes(item.size)}</p>
          </div>
        )}
        {!url && (
          <>
            {thumb && <img src={thumb} alt="" className="viewer-placeholder" style={mediaStyle} />}
            <div className="viewer-progress">
              {error ? (
                <span className="error">{error}</span>
              ) : (
                <div className="progress" role="progressbar" aria-label="Decrypting" aria-valuenow={Math.round(progress * 100)}>
                  <div style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
              )}
            </div>
          </>
        )}
      </ZoomStage>

      {chrome && (
        <>
          <header className="viewer-top">
            <Glass clear>
              <IconButton icon={ChevronLeftIcon} label="Back" onClick={onClose} />
            </Glass>
            <span className="spacer" />
            <Glass clear>
            {(isImage || isVideo) && !isTrashed && !isPending && (
              <IconButton
                icon={RotateCcwIcon}
                label="Rotate"
                onClick={() => vault.rotate(item.id).catch((e) => toast((e as Error).message))}
              />
            )}
            <IconButton icon={EllipsisIcon} label="More options" onClick={() => setPanel("menu")} />
            </Glass>
          </header>
          <footer className="viewer-bottom">
            <Glass clear className="viewer-actions">
            <IconButton icon={ShareIcon} label="Export" onClick={() => setPanel("export")} />
            {isTrashed || isPending ? (
              <span className="icon-btn-spacer" aria-hidden="true" />
            ) : (
              <IconButton
                icon={HeartIcon}
                filled={!!item.fav}
                label={item.fav ? "Remove from favorites" : "Add to favorites"}
                pressed={!!item.fav}
                className={item.fav ? "fav-on" : ""}
                onClick={() => vault.toggleFavorite(item.id).catch((e) => toast((e as Error).message))}
              />
            )}
            <IconButton icon={isTrashed ? Undo2Icon : Trash2Icon} label={isTrashed ? "Restore" : "Delete"} onClick={doDelete} />
            </Glass>
          </footer>
        </>
      )}

      {panel === "menu" && (
        <Sheet
          onClose={() => setPanel(null)}
          items={[
            { icon: InfoIcon, label: "Details", onSelect: () => setPanel("info") },
            ...(!isTrashed && !isPending
              ? [
                  { icon: FolderInputIcon, label: "Move to album", onSelect: () => setPanel("move") },
                  {
                    icon: ImagesIcon,
                    label: "Use as album cover",
                    onSelect: () => {
                      setPanel(null);
                      vault.setCover(item.album, item.id).then(() => toast("Cover updated"));
                    },
                  },
                ]
              : []),
          ]}
        />
      )}
      {panel === "export" && (
        <ExportSheet
          vault={vault}
          item={item}
          blob={url ? blobRef.current : null}
          isCover={vault.index.albums.find((a) => a.id === item.album)?.cover === item.id}
          isPending={isPending}
          onMove={() => setPanel("move")}
          onClose={() => setPanel(null)}
          toast={toast}
        />
      )}
      {panel === "move" && (
        <Sheet
          title="Move to"
          onClose={() => setPanel(null)}
          items={vault.index.albums
            .filter((a) => a.id !== item.album)
            .map((a) => ({
              label: a.name,
              onSelect: () => {
                setPanel(null);
                vault.move([item.id], a.id).then(() => {
                  toast(`Moved to ${a.name}`);
                  removeCurrent();
                });
              },
            }))}
        />
      )}
      {panel === "info" && (
        <Sheet
          title={item.name}
          onClose={() => setPanel(null)}
          items={[
            { label: "Size", value: formatBytes(item.size) },
            ...(item.w ? [{ label: "Dimensions", value: `${item.w} × ${item.h}` }] : []),
            { label: "Date created", value: new Date(item.taken).toLocaleString() },
            { label: "Date added", value: new Date(item.added).toLocaleString() },
          ]}
        />
      )}
    </div>
  );
}
