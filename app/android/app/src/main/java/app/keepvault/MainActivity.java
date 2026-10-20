package app.keepvault;

import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before the bridge starts.
        registerPlugin(GalleryPlugin.class);
        registerPlugin(ShareTargetsPlugin.class);
        super.onCreate(savedInstanceState);

        // Screenshots are allowed; only the Recents / app-switcher preview is hidden.
        // Android 13+ has a switch for exactly that.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(false);
        }
    }

    // Older Android has no separate switch, so FLAG_SECURE is set only while the app
    // is leaving the screen (when Recents takes its snapshot) and cleared on return,
    // which keeps screenshots working while you use the app.
    @Override
    public void onPause() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }
}
