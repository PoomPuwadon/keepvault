import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.keepvault",
  appName: "KeepVault",
  webDir: "dist",
  android: {
    // WebView origin is https://localhost (allowed by the Worker's CORS).
    allowMixedContent: false,
    backgroundColor: "#0d0f14",
  },
};

export default config;
