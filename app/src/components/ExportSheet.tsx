import { DownloadIcon, EllipsisIcon, FolderInputIcon, ImagesIcon, ShareIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { canWebShare, exportFile, hasShareTargets, isIOS, listShareTargets, shareFile, type ShareTarget } from "../lib/platform";
import type { Item, Vault } from "../lib/vault";
import { Thumb } from "./Thumb";
import { Icon } from "./ui";

interface Props {
  vault: Vault;
  item: Item;
  /** The decrypted file, once the viewer has it. */
  blob: Blob | null;
  isCover: boolean;
  isPending: boolean;
  onMove: () => void;
  onClose: () => void;
  toast: (msg: string) => void;
}

const MAX_TARGETS = 7; // + "More" = two rows of four

/**
 * KeepSafe-style export sheet: what's selected, album actions, export, then a
 * row of apps to send it to directly (Android) with "More" for the full menu.
 */
export function ExportSheet({ vault, item, blob, isCover, isPending, onMove, onClose, toast }: Props) {
  const [targets, setTargets] = useState<ShareTarget[] | null>(hasShareTargets ? null : []);
  const panel = useRef<HTMLDivElement>(null);
  const isVideo = item.mime.startsWith("video/");

  useEffect(() => {
    if (!hasShareTargets) return;
    let live = true;
    listShareTargets(item.mime)
      .then((t) => live && setTargets(t.slice(0, MAX_TARGETS)))
      .catch(() => live && setTargets([]));
    return () => {
      live = false;
    };
  }, [item.mime]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const need = () => {
    if (!blob) toast("Still decrypting…");
    return blob;
  };

  const doExport = async () => {
    const b = need();
    if (!b) return;
    onClose();
    try {
      const { message } = await exportFile(b, item.name, item.taken);
      if (message) toast(message);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const doShare = async (target?: ShareTarget) => {
    const b = need();
    if (!b) return;
    onClose();
    try {
      await shareFile(b, item.name, target);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const exportLabel = hasShareTargets ? "Export to Gallery" : isIOS ? "Save to Photos or share…" : "Download";
  const exportIcon = hasShareTargets ? SquareArrowOutUpRightIcon : isIOS ? ShareIcon : DownloadIcon;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={panel} className="sheet export-sheet" role="dialog" aria-modal="true" aria-label="Export" onClick={(e) => e.stopPropagation()}>
        <div className="grabber" aria-hidden="true" />
        <div className="export-head">
          <Thumb vault={vault} item={item} className="export-thumb" />
          <span>1 {isVideo ? "video" : "photo"} selected</span>
        </div>

        <ul className="sheet-list">
          <li>
            <button
              type="button"
              className="sheet-item"
              disabled={isCover || isPending}
              onClick={() => {
                onClose();
                vault.setCover(item.album, item.id).then(() => toast("Album cover updated"));
              }}
            >
              <Icon icon={ImagesIcon} className="sheet-icon" />
              <span className="sheet-label">
                Make album cover
                {(isCover || isPending) && (
                  <span className="sheet-hint">{isPending ? "Available once it's backed up" : "Already the cover"}</span>
                )}
              </span>
            </button>
          </li>
          <li>
            <button type="button" className="sheet-item" disabled={isPending} onClick={onMove}>
              <Icon icon={FolderInputIcon} className="sheet-icon" />
              <span className="sheet-label">
                Move to album
                {isPending && <span className="sheet-hint">Available once it's backed up</span>}
              </span>
            </button>
          </li>
        </ul>
        <div className="sheet-divider" />
        <ul className="sheet-list">
          <li>
            <button type="button" className="sheet-item" onClick={doExport}>
              <Icon icon={exportIcon} className="sheet-icon" />
              <span className="sheet-label">{exportLabel}</span>
            </button>
          </li>
          {!hasShareTargets && !isIOS && canWebShare && (
            <li>
              <button type="button" className="sheet-item" onClick={() => doShare()}>
                <Icon icon={ShareIcon} className="sheet-icon" />
                <span className="sheet-label">Share…</span>
              </button>
            </li>
          )}
        </ul>

        {hasShareTargets && (
          <>
            <div className="sheet-divider" />
            <div className="share-grid" role="group" aria-label="Send to app">
              {targets === null
                ? Array.from({ length: 8 }, (_, i) => <span key={i} className="share-app loading" aria-hidden="true" />)
                : [
                    ...targets.map((t) => (
                      <button key={t.id} type="button" className="share-app" onClick={() => doShare(t)}>
                        <img src={t.icon} alt="" />
                        <span>{t.label}</span>
                      </button>
                    )),
                    <button key="more" type="button" className="share-app" onClick={() => doShare()}>
                      <span className="share-more" aria-hidden="true">
                        <Icon icon={EllipsisIcon} size={26} />
                      </span>
                      <span>More</span>
                    </button>,
                  ]}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
