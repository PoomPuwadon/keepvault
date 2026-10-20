package app.keepvault;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Saves an exported (decrypted) file into the shared gallery through MediaStore:
 * photos → Pictures/KeepVault, videos → Movies/KeepVault, anything else → Download/KeepVault.
 * Android 10+ (scoped storage) needs no storage permission for this.
 */
@CapacitorPlugin(name = "Gallery")
public class GalleryPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String path = call.getString("path");
        String name = call.getString("name");
        String mime = call.getString("mime", "application/octet-stream");
        Long taken = call.getLong("taken");
        if (path == null || name == null) {
            call.reject("path and name are required");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // Android 9 and older need a storage permission; the app falls back to the share sheet.
            call.reject("Saving to the gallery needs Android 10 or newer", "UNSUPPORTED");
            return;
        }

        new Thread(() -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) saveToMediaStore(call, path, name, mime, taken);
        }).start();
    }

    @RequiresApi(api = Build.VERSION_CODES.Q)
    private void saveToMediaStore(PluginCall call, String path, String name, String mime, Long taken) {
            ContentResolver resolver = getContext().getContentResolver();
            Uri item = null;
            try {
                File src = new File(Uri.parse(path).getPath());
                boolean video = mime.startsWith("video/");
                boolean image = mime.startsWith("image/");
                Uri collection = video
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : image
                        ? MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                String dir = video ? Environment.DIRECTORY_MOVIES : image ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS;

                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, dir + "/KeepVault");
                if (taken != null && taken > 0) values.put(MediaStore.MediaColumns.DATE_TAKEN, taken);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                item = resolver.insert(collection, values);
                if (item == null) throw new Exception("The gallery refused the file");
                try (InputStream in = new FileInputStream(src); OutputStream out = resolver.openOutputStream(item)) {
                    if (out == null) throw new Exception("Couldn't open the gallery file");
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(item, done, null, null);

                JSObject ret = new JSObject();
                ret.put("uri", item.toString());
                ret.put("folder", dir + "/KeepVault");
                call.resolve(ret);
            } catch (Exception e) {
                if (item != null) resolver.delete(item, null, null);
                call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't save to the gallery");
            }
    }
}
