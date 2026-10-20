import { CloudOffIcon, FileIcon, HeartIcon, ImageIcon, PlayIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatDuration } from "../lib/media";
import type { Item, Vault } from "../lib/vault";
import { Icon } from "./ui";

interface Props {
  vault: Vault;
  item: Item | undefined;
  className?: string;
  /** Plaintext preview for a photo that's still uploading (object URL of the picked file). */
  previewUrl?: string;
  /** Shows the crossed-out cloud: this photo isn't backed up yet. */
  unsynced?: boolean;
  showFav?: boolean;
}

export function Thumb({ vault, item, className, previewUrl, unsynced, showFav }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !item) return;
    let live = true;
    vault.thumbUrl(item).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [visible, item, vault]);

  const src = url ?? previewUrl;
  const isVideo = item?.mime.startsWith("video/");
  const rot = item?.rot ?? 0;

  return (
    <div ref={ref} className={`thumb ${className ?? ""}`}>
      {src ? (
        <img src={src} alt="" draggable={false} style={rot ? { transform: `rotate(${rot}deg)` } : undefined} />
      ) : (
        // Empty album or undecodable file (e.g. HEIC on Android): a quiet placeholder.
        <Icon icon={!item || item.mime.startsWith("image/") ? ImageIcon : FileIcon} size={32} className="thumb-fallback" />
      )}
      {unsynced && (
        <span className="chip-badge" title="Not backed up yet">
          <Icon icon={CloudOffIcon} size={18} />
        </span>
      )}
      {isVideo && (
        <span className="video-badge">
          <Icon icon={PlayIcon} size={14} filled />
          {item?.dur && Number.isFinite(item.dur) ? formatDuration(item.dur) : ""}
        </span>
      )}
      {showFav && item?.fav && (
        <span className="fav-badge">
          <Icon icon={HeartIcon} size={16} filled />
        </span>
      )}
    </div>
  );
}
