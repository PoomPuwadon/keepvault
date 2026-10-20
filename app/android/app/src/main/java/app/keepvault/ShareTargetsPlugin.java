package app.keepvault;

import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.util.List;

/**
 * KeepSafe-style direct share row: lists the apps that accept a file of a given
 * type (label + icon), and sends a file straight to one of them, or opens the
 * system chooser ("More").
 */
@CapacitorPlugin(name = "ShareTargets")
public class ShareTargetsPlugin extends Plugin {

    @PluginMethod
    public void list(PluginCall call) {
        String mime = call.getString("mime", "*/*");
        new Thread(() -> {
            try {
                PackageManager pm = getContext().getPackageManager();
                Intent probe = new Intent(Intent.ACTION_SEND).setType(mime);
                List<ResolveInfo> found = pm.queryIntentActivities(probe, 0);
                JSArray out = new JSArray();
                String self = getContext().getPackageName();
                for (ResolveInfo ri : found) {
                    if (ri.activityInfo == null || self.equals(ri.activityInfo.packageName)) continue;
                    JSObject t = new JSObject();
                    t.put("id", ri.activityInfo.packageName + "/" + ri.activityInfo.name);
                    t.put("label", String.valueOf(ri.loadLabel(pm)));
                    t.put("icon", iconDataUrl(ri.loadIcon(pm)));
                    out.put(t);
                }
                JSObject ret = new JSObject();
                ret.put("targets", out);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't list apps");
            }
        }).start();
    }

    /** Send `path` (a file:// URI in the app cache) to `target` ("package/activity"), or the chooser if absent. */
    @PluginMethod
    public void send(PluginCall call) {
        String path = call.getString("path");
        String mime = call.getString("mime", "*/*");
        String target = call.getString("target");
        if (path == null) {
            call.reject("path is required");
            return;
        }
        try {
            File file = new File(Uri.parse(path).getPath());
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(mime)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent launch;
            if (target != null && target.contains("/")) {
                String[] parts = target.split("/", 2);
                send.setComponent(new ComponentName(parts[0], parts[1]));
                launch = send;
            } else {
                launch = Intent.createChooser(send, null);
            }
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().startActivity(launch);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Couldn't share");
        }
    }

    private static String iconDataUrl(Drawable d) {
        int size = 96;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        d.setBounds(0, 0, size, size);
        d.draw(c);
        ByteArrayOutputStream png = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.PNG, 100, png);
        return "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP);
    }
}
