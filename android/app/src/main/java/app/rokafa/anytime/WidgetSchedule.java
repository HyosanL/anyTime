package app.rokafa.anytime;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/** Pure local selection. Korea time, Monday = 1, half-open intervals. */
final class WidgetSchedule {
    static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    static final long MAX_AGE = 14L * 86400000;
    static final class Slot {
        final int day, start, end;
        final String title, room;
        final LocalDate exam;
        int color, fg;   // 앱 시간표 테마색. 0 = 저장본에 없음
        Slot(int day, int start, int end, String title, String room) {
            this(day, start, end, title, room, null);
        }
        Slot(int day, int start, int end, String title, String room, LocalDate exam) {
            this.exam = exam;
            this.day = day;
            this.start = start;
            this.end = end;
            this.title = title;
            this.room = room;
        }
        String time() { return (exam == null ? "" : "시험 ") + clock(start) + "–" + clock(end); }
        String line() { return (exam == null ? "" : "시험 ") + clock(start) + "  " + title + (room.isEmpty() ? "" : " · " + room); }
    }

    final List<Slot> remaining = new ArrayList<>();
    final List<Slot> week = new ArrayList<>();
    final boolean examMode;
    LocalDate weekStart;
    long refresh;
    final long dayStart;
    final String date;
    String message;
    // 오늘 남은 일정이 없을 때 작은 위젯이 대신 보여 주는 다음 수업일(시험일).
    final List<Slot> ahead = new ArrayList<>();
    String aheadLabel;
    int ongoing;
    Slot nextExam;
    boolean paused;   // 방해금지 기간: 실시간 알림을 띄우지 않는다

    WidgetSchedule(long now, long updated, List<Slot> blocks) {
        this(now, updated, blocks, null); // mixed notification panel
    }

    WidgetSchedule(long now, long updated, List<Slot> blocks, Boolean exams) {
        examMode = Boolean.TRUE.equals(exams);
        ZonedDateTime at = Instant.ofEpochMilli(now).atZone(SEOUL);
        LocalDate today = at.toLocalDate();
        weekStart = today.minusDays(today.getDayOfWeek().getValue() - 1L);
        long start = at.toLocalDate().atStartOfDay(SEOUL).toInstant().toEpochMilli();
        dayStart = start;
        long midnight = start + 86400000L;
        int minute = at.getHour() * 60 + at.getMinute();
        date = at.getMonthValue() + "월 " + at.getDayOfMonth() + "일";
        if (updated <= 0 || now < updated || now - updated >= MAX_AGE) {
            message = updated <= 0 ? "앱에서 시간표를 확인하세요" : "앱을 열어 갱신하세요";
            return;
        }
        refresh = Math.min(midnight, updated + MAX_AGE);
        if (examMode) {
            LocalDate next = null;
            for (Slot slot : blocks) {
                if (slot.exam == null || slot.exam.isBefore(today) || !valid(slot)) continue;
                if (next == null || slot.exam.isBefore(next)) next = slot.exam;
            }
            if (next != null) weekStart = next.minusDays(next.getDayOfWeek().getValue() - 1L);
        }
        boolean hadClass = false;
        for (Slot slot : blocks) {
            if (!valid(slot) || (exams != null && examMode != (slot.exam != null))) continue;
            if (exams != null && (slot.exam == null ||
                    (!slot.exam.isBefore(weekStart) && slot.exam.isBefore(weekStart.plusDays(7))))) week.add(slot);
            if (slot.exam != null) {
                if (slot.exam.isAfter(at.toLocalDate()) && (nextExam == null ||
                        slot.exam.isBefore(nextExam.exam) ||
                        (slot.exam.equals(nextExam.exam) && slot.start < nextExam.start))) nextExam = slot;
                if (!slot.exam.equals(at.toLocalDate())) continue;
            } else if (slot.day != at.getDayOfWeek().getValue()) continue;
            hadClass = true;
            if (slot.end <= minute) continue;
            remaining.add(slot);
            boolean current = slot.start <= minute;
            if (current) ongoing++;
            refresh = Math.min(refresh, start + (current ? slot.end : slot.start) * 60000L);
        }
        week.sort(Comparator.comparingInt((Slot slot) -> slot.day).thenComparingInt(slot -> slot.start));
        remaining.sort(Comparator.comparingInt((Slot slot) -> slot.start <= minute ? 0 : 1)
                .thenComparingInt(slot -> slot.exam == null ? 1 : 0)
                .thenComparingInt(slot -> slot.start));
        if (exams != null && remaining.isEmpty()) lookAhead(today, blocks);
        String noun = examMode ? "시험" : "수업";
        if (remaining.isEmpty()) message = hadClass ? "오늘 " + noun + "을 마쳤어요" : "오늘 " + noun + "이 없어요";
    }

    private void lookAhead(LocalDate today, List<Slot> blocks) {
        for (int offset = 1; offset <= (examMode ? 14 : 7) && ahead.isEmpty(); offset++) {
            LocalDate day = today.plusDays(offset);
            for (Slot slot : blocks) {
                if (!valid(slot)) continue;
                boolean match = examMode ? day.equals(slot.exam)
                        : slot.exam == null && slot.day == day.getDayOfWeek().getValue();
                if (match) ahead.add(slot);
            }
            if (ahead.isEmpty()) continue;
            String when = offset == 1 ? "내일" : examMode ? day.getMonthValue() + "/" + day.getDayOfMonth()
                    : "월화수목금토일".charAt(day.getDayOfWeek().getValue() - 1) + "요일";
            aheadLabel = when + (examMode ? " 시험" : " 수업");
        }
        ahead.sort(Comparator.comparingInt((Slot slot) -> slot.start));
    }

    // 자동 보기: 첫 시험 전의 마지막 수업이 끝나면 시험표. 시험 기간에는 시험 사이에도 유지한다.
    static boolean examPeriod(long now, List<Slot> blocks) {
        ZonedDateTime at = Instant.ofEpochMilli(now).atZone(SEOUL);
        LocalDate today = at.toLocalDate();
        int minute = at.getHour() * 60 + at.getMinute();
        Slot first = null;
        boolean begun = false;
        for (Slot slot : blocks) {
            if (slot.exam == null || !valid(slot)) continue;
            boolean over = slot.exam.isBefore(today) || slot.exam.equals(today) && slot.end <= minute;
            if (over) begun |= !slot.exam.isBefore(today.minusDays(4));
            else if (first == null || slot.exam.isBefore(first.exam)
                    || slot.exam.equals(first.exam) && slot.start < first.start) first = slot;
        }
        if (first == null || first.exam.isAfter(today.plusDays(7))) return false;
        if (begun) return true;
        for (LocalDate day = today; !day.isAfter(first.exam); day = day.plusDays(1)) {
            for (Slot slot : blocks) {
                if (slot.exam != null || !valid(slot) || slot.day != day.getDayOfWeek().getValue()) continue;
                if (day.equals(today) && slot.end <= minute) continue;
                if (day.equals(first.exam) && slot.end > first.start) continue;
                return false;
            }
        }
        return true;
    }

    // 홈에서 고른 값은 고를 때의 자동 판정이 그대로인 동안, until 날짜까지만 따른다.
    static boolean showExams(long now, List<Slot> blocks, boolean pickExams, boolean pickAuto, String until) {
        boolean auto = examPeriod(now, blocks);
        String today = Instant.ofEpochMilli(now).atZone(SEOUL).toLocalDate().toString();
        return pickAuto == auto && today.compareTo(until) <= 0 ? pickExams : auto;
    }

    private static boolean valid(Slot s) {
        return s.day >= 1 && s.day <= 7 && s.start >= 0 && s.end <= 1440 && s.start < s.end &&
                (s.exam == null || s.exam.getDayOfWeek().getValue() == s.day);
    }

    static String clock(int time) {
        return String.format(Locale.KOREA, "%02d:%02d", time / 60, time % 60);
    }
    String status() {
        if (remaining.isEmpty() && aheadLabel != null) return aheadLabel;
        if (remaining.isEmpty() && nextExam != null) return "다음 시험 · " +
                nextExam.exam.getMonthValue() + "/" + nextExam.exam.getDayOfMonth();
        if (remaining.isEmpty()) return examMode ? "오늘 시험" : "오늘 수업";
        if (remaining.get(0).exam != null) {
            if (ongoing > 1) return "시험 포함 " + ongoing + "개 진행 중";
            return ongoing == 1 ? "시험 중 · " + clock(remaining.get(0).end) + " 종료" : "오늘 시험";
        }
        if (ongoing > 1) return "수업 " + ongoing + "개 진행 중";
        if (ongoing == 1) return "수업 중 · " + clock(remaining.get(0).end) + " 종료";
        return "다음 수업 · " + clock(remaining.get(0).start) + " 시작";
    }
    String body(int limit) {
        if (message != null) return nextExam == null ? message : nextExam.line();
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < Math.min(remaining.size(), limit); i++) {
            if (i > 0) text.append('\n');
            text.append(remaining.get(i).line());
        }
        return text.toString();
    }
    // ---- 실시간 수업 알림: 지금 수업, 다음 수업, 남은 시간 ----
    static final int LIVE_LEAD = 60;   // 첫 수업·공강 뒤 수업은 시작 60분 전부터 보여 준다
    Slot current() { return ongoing > 0 ? remaining.get(0) : null; }
    Slot upcoming() { return remaining.size() > ongoing ? remaining.get(ongoing) : null; }
    long at(int minute) { return dayStart + minute * 60000L; }
    boolean live(long now) {
        if (paused) return false;
        Slot next = upcoming();
        return current() != null || next != null && at(next.start - LIVE_LEAD) <= now;
    }
    long liveRefresh(long now) {
        Slot next = upcoming();
        return !paused && !live(now) && next != null ? Math.min(refresh, at(next.start - LIVE_LEAD)) : refresh;
    }
    static String name(Slot s) { return (s.exam == null ? "" : "시험 ") + s.title; }
    static String where(Slot s) { return s.room == null || s.room.isEmpty() ? "" : s.room + " · "; }
}
