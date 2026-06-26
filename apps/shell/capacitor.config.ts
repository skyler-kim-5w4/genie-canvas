import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.anr.shell",
  appName: "Genie Canvas",
  webDir: "dist",
  android: {
    // allow http (e.g. http://mac-ip:8787) in addition to https tunnels
    allowMixedContent: true,
  },
};

export default config;
