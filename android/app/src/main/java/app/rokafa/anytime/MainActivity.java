package app.rokafa.anytime;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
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
    }

    // 앱에서 시간표를 고치고 나가면 위젯이 바로 따라오게 한다.
    @Override
    public void onPause() {
        super.onPause();
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        new TimeWidget().onUpdate(this, manager, manager.getAppWidgetIds(new ComponentName(this, TimeWidget.class)));
    }
}
