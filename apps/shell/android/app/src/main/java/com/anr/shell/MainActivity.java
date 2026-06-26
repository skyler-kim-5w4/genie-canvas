package com.anr.shell;

import android.os.Bundle;
import android.view.View;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyLightBars();
    }

    @Override
    public void onResume() {
        super.onResume();
        // Re-apply after Capacitor / the WebView finish setup, which can otherwise
        // reset the bar appearance back to dark icons.
        applyLightBars();
    }

    // Force DARK status-bar icons and nav-bar buttons on our light "Liquid Glass" UI.
    // (true = dark icons, visible on the light background.) Posted + delayed so it
    // wins over later resets.
    private void applyLightBars() {
        final View decor = getWindow().getDecorView();
        decor.post(() -> setLightBars(true));
        decor.postDelayed(() -> setLightBars(true), 400);
    }

    private void setLightBars(boolean light) {
        WindowInsetsControllerCompat c =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setAppearanceLightStatusBars(light);
        c.setAppearanceLightNavigationBars(light);
    }
}
