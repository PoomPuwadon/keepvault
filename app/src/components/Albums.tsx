import { CloudCheckIcon, CloudIcon, CloudUploadIcon, FolderPlusIcon, GlobeIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";
import type { Nav, Upload } from "../App";
import { uploader } from "../lib/outbox";
import { isIOS } from "../lib/platform";
import { albumCover, type Vault } from "../lib/vault";
import { Thumb } from "./Thumb";
import { Glass, Icon, IconButton, Sheet, TextDialog } from "./ui";

interface Props {
  vault: Vault;
  go: (n: Nav) => void;
  uploads: Upload[];
  onImport: (album: string) => void;
}

// The private browser (🌐) needs a native browser view; it ships in a later
// build, and is never shown on iOS where a web app can't embed most sites.
const SHOW_BROWSER = false && !isIOS;

export function Albums({ vault, go, uploads, onImport }: Props) {
  const [newAlbum, setNewAlbum] = useState(false);
  const [backup, setBackup] = useState(false);
  const { albums } = vault.index;
  const pending = uploads.filter((u) => !u.error);
  const failed = uploads.filter((u) => u.error);

  return (
    <div className="screen with-bottom-bar">
      <header className="large-header">
        <h1>Albums</h1>
        <Glass className="header-actions">
          <IconButton
            icon={CloudIcon}
            label={pending.length ? `Backup: ${pending.length} waiting` : "Backup status"}
            badge={pending.length > 0 || failed.length > 0}
            onClick={() => setBackup(true)}
          />
          <IconButton icon={FolderPlusIcon} label="New album" onClick={() => setNewAlbum(true)} />
        </Glass>
      </header>

      <main className="album-grid">
        {albums.map((a) => (
          <button key={a.id} type="button" className="album-tile" onClick={() => go({ screen: "album", album: a.id })}>
            <Thumb vault={vault} item={albumCover(vault.index, a)} className="album-cover" />
            <span className="album-name">{a.name}</span>
          </button>
        ))}
      </main>

      <nav className="bottom-bar" aria-label="Main">
        <button type="button" className="tab-item glass" onClick={() => go({ screen: "settings" })}>
          <Icon icon={SettingsIcon} />
          <span>Settings</span>
        </button>
        <button type="button" className="fab docked" aria-label="Add photos to Main Album" onClick={() => onImport("main")}>
          <Icon icon={PlusIcon} size={30} />
        </button>
        {SHOW_BROWSER ? (
          <button type="button" className="tab-item glass" onClick={() => {}}>
            <Icon icon={GlobeIcon} />
            <span>Browser</span>
          </button>
        ) : (
          <span className="tab-spacer" aria-hidden="true" />
        )}
      </nav>

      {newAlbum && (
        <TextDialog
          title="New album"
          confirm="Create"
          onClose={() => setNewAlbum(false)}
          onSubmit={async (name) => {
            setNewAlbum(false);
            const a = await vault.createAlbum(name);
            go({ screen: "album", album: a.id });
          }}
        />
      )}

      {backup && (
        <Sheet
          title="Backup"
          onClose={() => setBackup(false)}
          items={
            pending.length || failed.length
              ? [
                  ...(pending.length
                    ? [
                        {
                          icon: CloudUploadIcon,
                          label: `${pending.length} item${pending.length > 1 ? "s" : ""} not backed up yet`,
                          value: uploader.lastError ? "Waiting for connection" : "Uploading…",
                        },
                      ]
                    : []),
                  ...failed.map((f) => ({ icon: CloudIcon, label: f.name, value: "Failed", danger: true })),
                ]
              : [{ icon: CloudCheckIcon, label: "Everything is backed up", value: `${vault.index.items.length} items` }]
          }
        />
      )}
    </div>
  );
}
