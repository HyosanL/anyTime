package app.rokafa.anytime;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class TimeWidget extends AppWidgetProvider {
    static final String STORAGE = "CapacitorStorage";
    static final String PANEL = "schedulePanel";
    private static final String CHANNEL = "schedule-summary";
    private static final String REFRESH = "app.rokafa.anytime.REFRESH_SCHEDULE";
    private static final int SUMMARY = 702;
    // 이 크기(dp) 이상이면 주간 격자, 아니면 오늘 요약. 5열이 읽히는 최소선이다.
    private static final int GRID_MIN_WIDTH = 250, GRID_MIN_HEIGHT = 220;
    // RemoteViews 비트맵은 프로세스 간 전달 한도가 있어 1MB 미만으로 묶는다.
    private static final float MAX_BITMAP_BYTES = 900_000f;
    private static final int[] PASTEL = {0xFFFAD4D4, 0xFFFCE3C6, 0xFFF8F0B8, 0xFFD7EBC4,
            0xFFC8EBE3, 0xFFCDE3F7, 0xFFDCD6F5, 0xFFF2D3EC};
    private static final String[] DAYS = {"월", "화", "수", "목", "금", "토", "일"};

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (REFRESH.equals(action) || Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) refresh(context);
        else super.onReceive(context, intent);
    }
    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }
    @Override public void onDisabled(Context context) { refresh(context); }
    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        refresh(context);
    }

    static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, TimeWidget.class));
        SharedPreferences prefs = context.getSharedPreferences(STORAGE, Context.MODE_PRIVATE);
        boolean panel = "1".equals(prefs.getString(PANEL, ""));
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(context, SUMMARY,
                new Intent(context, TimeWidget.class).setAction(REFRESH), PendingIntent.FLAG_IMMUTABLE);
        panel = panel && notifications.areNotificationsEnabled();
        if (!panel) notifications.cancel(CHANNEL, SUMMARY);
        if (ids.length == 0 && !panel) {
            alarms.cancel(alarm);
            return;
        }
        long now = System.currentTimeMillis();
        String saved = prefs.getString("widget", "");
        // 홈 위젯과 실시간 알림은 같은 수업/시험 선택을 따른다.
        WidgetSchedule schedule = read(saved, now);
        PendingIntent open = PendingIntent.getActivity(context, 0,
                new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        for (int id : ids) {
            int[] size = size(manager.getAppWidgetOptions(id), landscape);
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.today_widget);
            boolean grid = schedule.refresh > 0 && size[0] >= GRID_MIN_WIDTH && size[1] >= GRID_MIN_HEIGHT;
            List<WidgetSchedule.Slot> list = schedule.remaining.isEmpty() ? schedule.ahead : schedule.remaining;
            if (grid) {
                views.setTextViewText(R.id.widget_title, weekTitle(schedule) + " · " + schedule.status());
                views.setViewVisibility(R.id.widget_body, View.GONE);
                views.setViewVisibility(R.id.widget_week, View.VISIBLE);
                // 위젯 안쪽 여백(12dp×2)과 제목 줄(약 22dp)을 뺀 실제 그림 영역.
                views.setImageViewBitmap(R.id.widget_week, grid(context, schedule, now, size[0] - 24, size[1] - 24 - 22));
                views.setContentDescription(R.id.widget_week, describe(schedule));
            } else if (!list.isEmpty()) {
                views.setTextViewText(R.id.widget_title, schedule.status());
                views.setViewVisibility(R.id.widget_body, View.GONE);
                views.setViewVisibility(R.id.widget_week, View.VISIBLE);
                views.setImageViewBitmap(R.id.widget_week, cards(context, list, schedule.remaining.isEmpty() ? 0 : schedule.ongoing, size[0] - 24, size[1] - 24 - 22));
                StringBuilder spoken = new StringBuilder(schedule.status());
                for (WidgetSchedule.Slot slot : list) spoken.append(". ").append(slot.line());
                views.setContentDescription(R.id.widget_week, spoken.toString());
            } else {
                views.setTextViewText(R.id.widget_title, schedule.status());
                views.setTextViewText(R.id.widget_body, schedule.body(size[1] >= 180 ? 5 : 2));
                views.setViewVisibility(R.id.widget_body, View.VISIBLE);
                views.setViewVisibility(R.id.widget_week, View.GONE);
            }
            views.setOnClickPendingIntent(R.id.widget_root, open);
            manager.updateAppWidget(id, views);
        }
        if (panel) panel(notifications, context, open, schedule, now);
        // 홈 위젯과 알림창 중 실제로 쓰는 쪽의 가장 이른 갱신 시각 하나만 예약한다.
        long next = 0;
        if (ids.length > 0) next = earliest(next, schedule.refresh, now);
        if (panel) next = earliest(next, schedule.liveRefresh(now), now);
        if (next <= now) alarms.cancel(alarm);
        // 위젯만 쓰면 기기를 깨우지 않는다. 실시간 알림은 수업 경계에 맞춰야 해서 깨운다(하루 몇 번).
        else if (!panel) alarms.set(AlarmManager.RTC, next, alarm);
        else if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms())
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm);
    }

    private static long earliest(long current, long candidate, long now) {
        return candidate > now && (current == 0 || candidate < current) ? candidate : current;
    }

    // 세로 배치는 폭 최소값·높이 최대값, 가로 배치는 폭 최대값·높이 최소값이 실제 크기다.
    private static int[] size(Bundle options, boolean landscape) {
        int width = options.getInt(landscape ? AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH
                : AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int height = options.getInt(landscape ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT
                : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        if (width <= 0) width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        if (height <= 0) height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        return new int[] {width, height};
    }

    private static void panel(NotificationManager manager, Context context, PendingIntent open,
                              WidgetSchedule schedule, long now) {
        if (!schedule.live(now) || !manager.areNotificationsEnabled()) {
            manager.cancel(CHANNEL, SUMMARY);
            return;
        }
        NotificationChannel channel = new NotificationChannel(CHANNEL, "실시간 수업 알림", NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
        WidgetSchedule.Slot current = schedule.current(), next = schedule.upcoming();
        WidgetSchedule.Slot main = current != null ? current : next;
        long target = schedule.at(current != null ? current.end : next.start);
        String when = WidgetSchedule.clock(current != null ? current.end : next.start)
                + (current != null ? " 종료" : " 시작");
        String title = (current != null ? "지금 · " : "다음 · ") + WidgetSchedule.name(main);
        String text = WidgetSchedule.where(main) + when;
        String big = current == null || next == null ? text : text + "\n다음 · " + WidgetSchedule.name(next)
                + " · " + WidgetSchedule.where(next) + WidgetSchedule.clock(next.start);
        long timeout = Math.max(1, schedule.refresh - now);
        // 잠금 화면에서 내용을 숨긴 사용자에게는 과목·강의실 없이 시각만 보인다.
        Notification hidden = live(context, target, timeout, open)
                .setContentTitle(current != null ? "수업 중" : "다음 일정").setContentText(when).build();
        Notification.Builder builder = live(context, target, timeout, open)
                .setContentTitle(title).setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(big))
                .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(hidden);
        // Android 16 의 실시간 업데이트 표시. 이전 버전은 일반 상시 알림이 된다.
        builder.getExtras().putBoolean("android.requestPromotedOngoing", true);
        Notification notification = builder.build();
        try { manager.notify(CHANNEL, SUMMARY, notification); }
        catch (SecurityException revoked) { manager.cancel(CHANNEL, SUMMARY); }
    }

    private static Notification.Builder live(Context context, long target, long timeout, PendingIntent open) {
        return new Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_schedule)
                .setWhen(target).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
                .setOngoing(true).setLocalOnly(true).setOnlyAlertOnce(true)
                .setTimeoutAfter(timeout).setContentIntent(open);
    }

    private static WidgetSchedule read(String saved, long now) {
        List<WidgetSchedule.Slot> slots = new ArrayList<>();
        try {
            JSONObject data = new JSONObject(saved);
            JSONArray blocks = data.getJSONArray("blocks");
            for (int i = 0; i < blocks.length(); i++) {
                try {
                    JSONObject b = blocks.getJSONObject(i);
                    LocalDate exam = null;
                    if (b.has("date")) exam = LocalDate.parse(b.optString("date"));
                    WidgetSchedule.Slot slot = new WidgetSchedule.Slot(b.getInt("day"), b.getInt("startMin"),
                            b.getInt("endMin"), b.getString("subject"), b.optString("room"), exam);
                    slot.color = color(b.optString("color"));
                    slot.fg = color(b.optString("fg"));
                    slots.add(slot);
                } catch (JSONException | DateTimeParseException badBlock) { continue; } // 잘못된 항목 하나만 버린다
            }
            String mode = data.optString("mode");
            // v 없는 예전 저장본의 'classes' 는 기본값이었다 → 자동.
            JSONObject pick = data.optJSONObject("pick");
            boolean exams = "exams".equals(mode) || !("classes".equals(mode) && data.optInt("v") == 2)
                    && (pick == null ? WidgetSchedule.examPeriod(now, slots)
                    : WidgetSchedule.showExams(now, slots, pick.optBoolean("exams"), pick.optBoolean("auto"),
                            pick.optString("until")));
            WidgetSchedule schedule = new WidgetSchedule(now, data.getLong("updated"), slots, exams);
            JSONObject pause = data.optJSONObject("pause");
            if (pause != null) {
                String day = Instant.ofEpochMilli(now).atZone(ZoneId.of("Asia/Seoul")).toLocalDate().toString();
                schedule.paused = day.compareTo(pause.optString("from")) >= 0 && day.compareTo(pause.optString("to")) <= 0;
            }
            return schedule;
        } catch (JSONException malformed) {
            return new WidgetSchedule(now, 0, slots, false);
        }
    }

    private static int color(String hex) {
        try { return hex.isEmpty() ? 0 : Color.parseColor(hex); }
        catch (IllegalArgumentException bad) { return 0; }
    }

    private static int fill(WidgetSchedule.Slot slot) {
        return slot.color != 0 ? slot.color : PASTEL[Math.abs(slot.title.hashCode() % PASTEL.length)];
    }

    // 작은 위젯: 수업마다 테마색 카드 한 장(과목 / 시각 · 강의실).
    private static Bitmap cards(Context context, List<WidgetSchedule.Slot> slots, int ongoing, int widthDp, int heightDp) {
        float density = context.getResources().getDisplayMetrics().density;
        float cap = (float) Math.sqrt(MAX_BITMAP_BYTES / Math.max(1f, widthDp * density * heightDp * density * 4f));
        float unit = density * Math.min(1f, cap);
        float font = Math.min(1.3f, Math.max(1f, context.getResources().getConfiguration().fontScale));
        int bw = Math.max(1, Math.round(Math.max(1, widthDp) * unit));
        int bh = Math.max(1, Math.round(Math.max(1, heightDp) * unit));
        Bitmap bitmap = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        float card = 36 * unit * font, gap = 4 * unit, pad = 7 * unit;
        int count = Math.max(1, (int) ((bh - 4 * unit + gap) / (card + gap)));
        Paint back = new Paint(Paint.ANTI_ALIAS_FLAG);
        TextPaint text = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        for (int i = 0; i < Math.min(count, slots.size()); i++) {
            WidgetSchedule.Slot slot = slots.get(i);
            float top = 4 * unit + i * (card + gap);
            back.setColor(fill(slot));
            canvas.drawRoundRect(new RectF(0, top, bw, top + card), 8 * unit, 8 * unit, back);
            text.setColor(slot.fg != 0 ? slot.fg : 0xFF222222);
            text.setTypeface(Typeface.DEFAULT_BOLD);
            text.setTextSize(13 * unit * font);
            line(canvas, (slot.exam != null ? "시험 " : "") + slot.title, text, pad, top + 15 * unit * font, bw - 2 * pad);
            text.setTypeface(Typeface.DEFAULT);
            text.setTextSize(11 * unit * font);
            String room = slot.room == null || slot.room.isEmpty() ? "" : "  " + slot.room;
            String time = i < ongoing ? WidgetSchedule.clock(slot.end) + "까지" : WidgetSchedule.clock(slot.start);
            line(canvas, time + room, text, pad, top + 30 * unit * font, bw - 2 * pad);
        }
        return bitmap;
    }

    private static void line(Canvas canvas, String value, TextPaint paint, float x, float y, float width) {
        canvas.drawText(TextUtils.ellipsize(value, paint, width, TextUtils.TruncateAt.END).toString(), x, y, paint);
    }

    // ---- 주간 격자 -------------------------------------------------------------------

    private static int column(WidgetSchedule.Slot slot) {
        return slot.exam != null ? slot.exam.getDayOfWeek().getValue() : slot.day;
    }

    private static boolean usable(WidgetSchedule.Slot slot) {
        int day = column(slot);
        return day >= 1 && day <= 7 && slot.start >= 0 && slot.start < slot.end && slot.end <= 1440;
    }

    private static List<WidgetSchedule.Slot> weekSlots(WidgetSchedule schedule) {
        List<WidgetSchedule.Slot> list = new ArrayList<>();
        if (schedule.week != null) for (WidgetSchedule.Slot slot : schedule.week) if (usable(slot)) list.add(slot);
        return list;
    }

    private static int lastDay(List<WidgetSchedule.Slot> slots) {
        int last = 5;   // 월~금, 주말 일정이 있으면 일요일 일정까지 토·일을 잇달아 붙인다
        for (WidgetSchedule.Slot slot : slots) last = Math.max(last, column(slot));
        return last;
    }

    private static String monthDay(LocalDate date) { return date.getMonthValue() + "/" + date.getDayOfMonth(); }

    private static String weekTitle(WidgetSchedule schedule) {
        if (!schedule.examMode) return "이번 주 수업";
        if (schedule.weekStart == null) return "시험";
        return "시험 " + monthDay(schedule.weekStart) + "–"
                + monthDay(schedule.weekStart.plusDays(lastDay(weekSlots(schedule)) - 1));
    }

    // 화면 읽기 프로그램용 — 그림이 담은 일정을 글로 풀어 준다.
    private static String describe(WidgetSchedule schedule) {
        List<WidgetSchedule.Slot> slots = weekSlots(schedule);
        if (slots.isEmpty()) return weekTitle(schedule) + ", 표시할 일정이 없어요";
        slots.sort(Comparator.comparingInt((WidgetSchedule.Slot s) -> column(s)).thenComparingInt(s -> s.start));
        StringBuilder text = new StringBuilder(weekTitle(schedule));
        for (WidgetSchedule.Slot slot : slots) {
            text.append(". ").append(DAYS[column(slot) - 1]).append("요일 ")
                    .append(WidgetSchedule.clock(slot.start)).append("부터 ")
                    .append(WidgetSchedule.clock(slot.end)).append("까지 ")
                    .append(slot.exam != null ? "시험 " : "").append(slot.title)
                    .append(slot.room == null || slot.room.isEmpty() ? "" : " " + slot.room);
        }
        return text.toString();
    }

    // 같은 요일에서 시간이 겹치는 일정은 칸을 나눠 나란히 놓는다. lane[i]=자리, count[i]=그 묶음의 칸 수.
    private static void lanes(List<WidgetSchedule.Slot> day, int[] lane, int[] count) {
        List<Integer> ends = new ArrayList<>();
        int from = 0, clusterEnd = 0;
        for (int i = 0; i < day.size(); i++) {
            WidgetSchedule.Slot slot = day.get(i);
            if (i > from && slot.start >= clusterEnd) {
                for (int j = from; j < i; j++) count[j] = ends.size();
                from = i;
                ends.clear();
            }
            int place = -1;
            for (int k = 0; k < ends.size(); k++) if (ends.get(k) <= slot.start) { place = k; break; }
            if (place < 0) { ends.add(slot.end); place = ends.size() - 1; } else ends.set(place, slot.end);
            lane[i] = place;
            clusterEnd = i == from ? slot.end : Math.max(clusterEnd, slot.end);
        }
        for (int j = from; j < day.size(); j++) count[j] = Math.max(1, ends.size());
    }

    private static StaticLayout wrap(String value, TextPaint paint, int width, int lines) {
        return StaticLayout.Builder.obtain(value, 0, value.length(), paint, width)
                .setIncludePad(false).setMaxLines(lines).setEllipsize(TextUtils.TruncateAt.END).build();
    }

    private static boolean cut(StaticLayout layout) {
        return layout != null && layout.getEllipsisCount(layout.getLineCount() - 1) > 0;
    }

    private static Bitmap grid(Context context, WidgetSchedule schedule, long now, int widthDp, int heightDp) {
        float density = context.getResources().getDisplayMetrics().density;
        float cap = (float) Math.sqrt(MAX_BITMAP_BYTES / Math.max(1f, widthDp * density * heightDp * density * 4f));
        float unit = density * Math.min(1f, cap);   // dp 하나가 차지하는 픽셀
        int bw = Math.max(1, Math.round(Math.max(1, widthDp) * unit));
        int bh = Math.max(1, Math.round(Math.max(1, heightDp) * unit));
        // 글자 크게 보기를 따르되 칸을 넘치지 않게 1.3배까지만.
        float font = Math.min(1.3f, Math.max(1f, context.getResources().getConfiguration().fontScale));
        Bitmap bitmap = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);

        List<WidgetSchedule.Slot> slots = weekSlots(schedule);
        int days = lastDay(slots);
        int lo = 9, hi = 15;
        if (!slots.isEmpty()) {
            int min = 1440, max = 0;
            for (WidgetSchedule.Slot slot : slots) { min = Math.min(min, slot.start); max = Math.max(max, slot.end); }
            lo = min / 60;
            hi = Math.min(24, (max + 59) / 60);
            if (hi - lo < 6) { hi = Math.min(24, lo + 6); lo = Math.max(0, hi - 6); }
        }
        int hours = hi - lo;
        float axis = 22 * unit, head = 31 * unit;
        float colW = (bw - axis) / days, hourH = (bh - head) / hours;
        int text = context.getColor(R.color.widget_text), muted = context.getColor(R.color.widget_muted);

        // 오늘이 이 주에 있으면 그 열을 옅게 칠한다.
        LocalDate today = Instant.ofEpochMilli(now).atZone(WidgetSchedule.SEOUL).toLocalDate();
        LocalDate start = schedule.weekStart;
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        if (start != null && !today.isBefore(start) && today.isBefore(start.plusDays(7))) {
            int col = today.getDayOfWeek().getValue();
            if (col <= days) {
                fill.setColor((muted & 0x00FFFFFF) | 0x33000000);
                canvas.drawRoundRect(new RectF(axis + (col - 1) * colW, 0, axis + col * colW, bh), 4 * unit, 4 * unit, fill);
            }
        }

        TextPaint label = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        label.setColor(text);
        label.setTextAlign(Paint.Align.CENTER);
        for (int d = 0; d < days; d++) {
            float center = axis + (d + 0.5f) * colW;
            label.setTypeface(Typeface.DEFAULT_BOLD);
            label.setTextSize(12 * unit * font);
            canvas.drawText(DAYS[d], center, 13 * unit * font, label);
            if (start != null) {
                label.setTypeface(Typeface.DEFAULT);
                label.setColor(muted);
                label.setTextSize(11 * unit * font);
                canvas.drawText(String.valueOf(start.plusDays(d).getDayOfMonth()), center, 26 * unit * font, label);
                label.setColor(text);
            }
        }

        Paint line = new Paint();
        line.setColor((muted & 0x00FFFFFF) | 0x55000000);
        line.setStrokeWidth(Math.max(1f, 0.5f * unit));
        label.setTextAlign(Paint.Align.RIGHT);
        label.setTypeface(Typeface.DEFAULT);
        label.setColor(muted);
        label.setTextSize(11 * unit * font);
        int step = hourH >= 14 * unit ? 1 : 2;
        for (int r = 0; r <= hours; r++) {
            float y = head + r * hourH;
            canvas.drawLine(axis, y, bw, y, line);
            if (r < hours && r % step == 0) canvas.drawText(String.valueOf(lo + r), axis - 4 * unit, y + 3 * unit, label);
        }

        TextPaint title = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextSize(11 * unit * font);
        for (int d = 1; d <= days; d++) {
            List<WidgetSchedule.Slot> day = new ArrayList<>();
            for (WidgetSchedule.Slot slot : slots) if (column(slot) == d) day.add(slot);
            day.sort(Comparator.comparingInt((WidgetSchedule.Slot s) -> s.start).thenComparingInt(s -> s.end));
            int[] lane = new int[day.size()], count = new int[day.size()];
            lanes(day, lane, count);
            for (int i = 0; i < day.size(); i++) {
                WidgetSchedule.Slot slot = day.get(i);
                float laneW = colW / count[i];
                float left = axis + (d - 1) * colW + laneW * lane[i] + 0.75f * unit;
                float top = head + (slot.start - lo * 60) / 60f * hourH + 0.5f * unit;
                RectF box = new RectF(left, top, left + laneW - 1.5f * unit,
                        top + Math.max(6 * unit, (slot.end - slot.start) / 60f * hourH - unit));
                fill.setColor(fill(slot));
                title.setColor(slot.fg != 0 ? slot.fg : 0xFF222222);
                canvas.drawRoundRect(box, 3 * unit, 3 * unit, fill);
                float pad = 1.5f * unit, inner = box.width() - 2 * pad;
                if (inner < 6 * unit) continue;
                // 11dp 가 기본. 좁은 칸에서 잘리면 9dp 까지만 줄인다. 강의실을 먼저 확보(길면 두 줄).
                StaticLayout name = null, place = null;
                for (float dp = 11; dp >= 9; dp--) {
                    title.setTextSize(dp * unit * font);
                    int lines = Math.max(1, (int) ((box.height() - 2 * pad) / title.getFontSpacing()));
                    place = null;
                    if (slot.room != null && !slot.room.isEmpty() && lines >= 2) {
                        TextPaint small = new TextPaint(title);
                        small.setTypeface(Typeface.DEFAULT);
                        place = wrap(slot.room, small, (int) inner, Math.min(2, lines - 1));
                    }
                    name = wrap(slot.title, title, (int) inner,
                            Math.max(1, Math.min(3, lines - (place == null ? 0 : place.getLineCount()))));
                    if (!cut(name) && !cut(place)) break;
                }
                canvas.save();
                canvas.clipRect(box);
                canvas.translate(box.left + pad, box.top + pad);
                name.draw(canvas);
                if (place != null) {
                    canvas.translate(0, name.getHeight());
                    place.draw(canvas);
                }
                canvas.restore();
            }
        }

        if (slots.isEmpty()) {
            label.setTextAlign(Paint.Align.CENTER);
            label.setTextSize(12 * unit * font);
            canvas.drawText(schedule.examMode ? "표시할 시험이 없어요" : "표시할 수업이 없어요",
                    axis + (bw - axis) / 2, head + (bh - head) / 2, label);
        }
        return bitmap;
    }
}
