package app.rokafa.anytime;

import android.content.SharedPreferences;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The previous Compose release stored session-specific data outside Capacitor.
        if (!getSharedPreferences("shell-upgrade", MODE_PRIVATE).getBoolean("v10", false)) {
            deleteSharedPreferences("today-copy");
            deleteSharedPreferences("class-reminder");
            getSystemService(android.app.NotificationManager.class).cancel(701);
            getSharedPreferences("shell-upgrade", MODE_PRIVATE).edit().putBoolean("v10", true).apply();
        }
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getSharedPreferences(TimeWidget.STORAGE, MODE_PRIVATE)
                .registerOnSharedPreferenceChangeListener(onSchedule);
        TimeWidget.refresh(this);
    }

    private final SharedPreferences.OnSharedPreferenceChangeListener onSchedule =
            (store, key) -> {
                if ("widget".equals(key) || TimeWidget.PANEL.equals(key)) TimeWidget.refresh(this);
            };

    @Override public void onDestroy() {
        getSharedPreferences(TimeWidget.STORAGE, MODE_PRIVATE)
                .unregisterOnSharedPreferenceChangeListener(onSchedule);
        super.onDestroy();
    }
}
