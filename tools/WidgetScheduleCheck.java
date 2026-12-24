package app.rokafa.anytime;

import java.time.Instant;
import java.util.List;
import app.rokafa.anytime.WidgetSchedule.Slot;

/** Run with javac and java as documented in NATIVE.md. No Android runtime required. */
public final class WidgetScheduleCheck {
    static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
    }
    public static void main(String[] args) {
        // Monday 09:00 in Seoul.
        long now = Instant.parse("2026-12-21T00:00:00Z").toEpochMilli();
        long min = 60000L;
        List<Slot> slots = List.of(
                new Slot(1, 660, 720, "later", "R3"),
                new Slot(1, 570, 620, "overlap", "R2"),
                new Slot(1, 540, 600, "first", "R1"),
                new Slot(1, 480, 540, "ended", "R0"),
                new Slot(1, 600, 600, "invalid", "R4"),
                new Slot(2, 480, 540, "tomorrow", "R5"));
        WidgetSchedule s = new WidgetSchedule(now, now, slots);
        check(s.ongoing == 1 && s.remaining.size() == 3, "start inclusive, end exclusive");
        check(s.refresh == now + 30*min, "next start");
        check(s.body(2).equals("09:00  first · R1\n09:30  overlap · R2"), "ordered home slots");
        check(s.current().title.equals("first") && s.upcoming().title.equals("overlap") && s.live(now), "current and next");
        s.paused = true;
        check(!s.live(now) && s.liveRefresh(now) == s.refresh, "paused period hides the live panel");
        check(s.at(s.current().end) == now + 60*min, "countdown to the class end");
        s = new WidgetSchedule(now + 30*min, now, slots);
        check(s.ongoing == 2 && s.refresh == now + 60*min, "overlap");
        s = new WidgetSchedule(now + 80*min, now, slots);
        check(s.ongoing == 0 && s.remaining.size() == 1 && s.refresh == now + 120*min, "gap");
        check(s.current() == null && s.upcoming().title.equals("later") && s.live(now + 80*min), "next within an hour");
        s = new WidgetSchedule(now + 180*min, now, slots);
        check(s.remaining.isEmpty() && s.refresh == now + 900*min && s.message.contains("마쳤"), "day finished");
        s = new WidgetSchedule(now + 900*min, now, slots);
        check(s.body(1).contains("tomorrow"), "KST midnight rollover");
        check(new WidgetSchedule(now, now, List.of()).message.contains("없어요"), "no classes");
        long expiry = now + WidgetSchedule.MAX_AGE;
        check(new WidgetSchedule(expiry - min, now, slots).refresh == expiry, "expiry cutoff");
        for (long saved : new long[]{0, now + 1, now - WidgetSchedule.MAX_AGE}) {
            s = new WidgetSchedule(now, saved, slots);
            check(s.remaining.isEmpty() && s.refresh == 0 && !s.live(now), "missing, future or expired");
        }
        Slot exam = new Slot(1, 540, 600, "private", "secret", java.time.LocalDate.parse("2026-12-21"));
        s = new WidgetSchedule(now, now, List.of(exam, slots.get(2)));
        check(s.status().contains("시험") && s.body(1).contains("private"), "exam priority");
        check(WidgetSchedule.name(s.current()).equals("시험 private") && WidgetSchedule.where(s.current()).equals("secret · "), "exam in the live notification");
        check(s.refresh == now + 60*min, "exam end boundary");
        s = new WidgetSchedule(now - 720*min, now - 720*min, List.of(exam));
        check(s.remaining.isEmpty() && s.status().contains("12/21") && !s.live(now - 720*min), "next dated exam");
        s = new WidgetSchedule(now - 121*min, now - 121*min, slots, false);
        check(!s.live(now - 121*min) && s.liveRefresh(now - 121*min) == now - 120*min, "hidden until an hour before");
        s = new WidgetSchedule(now + 7*86400000L, now, List.of(exam));
        check(s.remaining.isEmpty() && !s.status().contains("시험"), "no weekly repeat");
        Slot later = new Slot(5,600,630,"friday","",exam.exam.plusDays(4));
        Slot next = new Slot(7,570,610,"sunday","",exam.exam.plusDays(13));
        List<Slot> all = new java.util.ArrayList<>(slots);
        all.addAll(List.of(exam, later, next));
        s = new WidgetSchedule(now, now, all, false);
        check(s.week.size()==5 && s.week.get(0).start==480, "whole week, including ended");
        check(s.week.stream().noneMatch(t -> t.exam != null), "classes only");
        check(s.remaining.size()==3 && s.nextExam==null, "class summary only");
        s = new WidgetSchedule(now, now, all, true);
        check(s.week.equals(List.of(exam,later)), "only this exam week");
        check(s.remaining.equals(List.of(exam)), "only today exam");
        check(s.weekStart.equals(exam.exam), "Korean Monday");
        s = new WidgetSchedule(now + 86400000L, now, all, true);
        check(s.week.equals(List.of(exam,later)), "preserve earlier weekdays");
        s = new WidgetSchedule(now + 5*86400000L, now, all, true);
        check(s.week.equals(List.of(next)) && s.weekStart.equals(exam.exam.plusDays(7)), "next exam week");
        check(new WidgetSchedule(expiry,now,all,true).week.isEmpty(), "expiry empties week");
        s = new WidgetSchedule(now + 180*min, now, slots, false);
        check(s.status().equals("내일 수업") && s.ahead.size()==1 && s.ahead.get(0).title.equals("tomorrow"), "tomorrow after classes");
        s = new WidgetSchedule(now + 86400000L + 600*min, now, slots, false);
        check(s.status().equals("월요일 수업") && s.ahead.size()==4, "skips empty days");
        s = new WidgetSchedule(now, now, slots, false);
        check(s.ahead.isEmpty(), "today first");
        s = new WidgetSchedule(now, now, all, true);
        check(s.ahead.isEmpty(), "exam today");
        s = new WidgetSchedule(now + 86400000L, now, all, true);
        check(s.status().equals("12/25 시험") && s.ahead.equals(List.of(later)), "next exam day");
        // 시험은 수요일 09:00. 화요일 마지막 수업(08:00–09:00)이 끝나는 순간 바뀐다.
        Slot wed = new Slot(3, 540, 600, "midterm", "", java.time.LocalDate.parse("2026-12-23"));
        Slot mon = new Slot(1, 540, 600, "mon", ""), tue = new Slot(2, 480, 540, "tue", "");
        List<Slot> week = List.of(mon, tue, wed);
        check(!WidgetSchedule.examPeriod(now, week), "classes still left");
        check(!WidgetSchedule.examPeriod(now + 86400000L - min, week), "one minute before the last class ends");
        check(WidgetSchedule.examPeriod(now + 86400000L, week), "last class over");
        Slot fri = new Slot(5, 540, 600, "final", "", java.time.LocalDate.parse("2026-12-25"));
        Slot thu = new Slot(4, 540, 600, "thu", "");
        check(WidgetSchedule.examPeriod(now + 3*86400000L, List.of(thu, wed, fri)), "stays between exams");
        check(!WidgetSchedule.examPeriod(now + 5*86400000L, week), "after the last exam");
        check(!WidgetSchedule.showExams(now + 86400000L, week, false, true, "2026-12-23"), "home pick wins");
        check(WidgetSchedule.showExams(now + 86400000L, week, false, false, "2026-12-23"), "pick ends at the switch");
        check(WidgetSchedule.showExams(now, week, true, false, "2026-12-23"), "early peek");
        check(!WidgetSchedule.showExams(now, week, true, false, "2026-12-20"), "expired pick");
        System.out.println("WidgetSchedule checks passed");
    }
}
