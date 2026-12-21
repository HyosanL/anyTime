package app.rokafa.anytime;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

// 웹 화면이 저장한 주간 블록(src/lib/native.js saveWidget)에서 오늘 것만 그린다.
public class TimeWidget extends AppWidgetProvider {
    private static final long STALE_MS = 14L * 24 * 60 * 60 * 1000;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.today_widget);
        views.setTextViewText(R.id.widget_body, today(context));
        views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(
            context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
        manager.updateAppWidget(ids, views);
    }

    private static String today(Context context) {
        String saved = context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE).getString("widget", "");
        try {
            JSONObject data = new JSONObject(saved);
            if (System.currentTimeMillis() - data.getLong("updated") > STALE_MS) return "앱을 열어 갱신하세요";
            Calendar now = Calendar.getInstance(TimeZone.getTimeZone("Asia/Seoul"));
            int day = (now.get(Calendar.DAY_OF_WEEK) + 5) % 7 + 1;   // 1=월
            JSONArray blocks = data.getJSONArray("blocks");
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < blocks.length(); i++) {
                JSONObject b = blocks.getJSONObject(i);
                if (b.getInt("day") != day) continue;
                int start = b.getInt("startMin");
                if (out.length() > 0) out.append('\n');
                out.append(String.format(Locale.KOREA, "%02d:%02d  %s", start / 60, start % 60, b.getString("subject")));
                String room = b.optString("room");
                if (!room.isEmpty()) out.append(" · ").append(room);
            }
            return out.length() > 0 ? out.toString() : "오늘 수업이 없어요";
        } catch (org.json.JSONException e) {
            return "로그인하면 오늘 수업이 보여요";
        }
    }
}
