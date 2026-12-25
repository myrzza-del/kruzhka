package ru.kruzhka.app;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * Что показывают виджеты (решения 108 и 122): «Занятия на сегодня» (3×2), «Ближайшее
 * занятие» (2×1) и «Неделя» (4×3). Без зависимостей от Android — проверяется тестом
 * tests/android/widget-model.test.mjs.
 */
public final class WidgetModel {
    private WidgetModel() {}

    /** Сколько строк занятий помещается; остальное — «и ещё N». */
    public static final int MAX_LINES = 5;
    public static final String ALL = "";
    public static final String ALL_LABEL = "Все дети";
    public static final String NO_DATA = "Откройте Кружку, чтобы показать занятия";
    public static final String EMPTY = "Сегодня занятий нет";
    public static final String NEXT_NONE = "Ближайших занятий нет";
    public static final String WEEK_EMPTY = "На неделе занятий нет";
    /** Сколько строк помещается в «Неделю» 4×3 (заголовки дней тоже строки). */
    public static final int MAX_WEEK_LINES = 7;
    /** На сколько дней вперёд «Ближайшее» ищет занятие: столько дней передаёт приложение. */
    public static final int NEXT_HORIZON = 14;

    private static final String[] MONTHS = {
        "января", "февраля", "марта", "апреля", "мая", "июня",
        "июля", "августа", "сентября", "октября", "ноября", "декабря",
    };
    private static final String[] WEEKDAYS = { "пн", "вт", "ср", "чт", "пт", "сб", "вс" };

    /** Занятия на дату; null — на эту дату данных нет (приложение давно не открывали). */
    public interface Days {
        List<Lesson> on(LocalDate date);
    }

    public static final class Child {
        public final String id;
        public final String name;
        public final int color;

        public Child(String id, String name, int color) {
            this.id = id;
            this.name = name;
            this.color = color;
        }
    }

    public static final class Lesson {
        public final String child;
        public final String time;
        public final String title;
        public final String room;

        public Lesson(String child, String time, String title, String room) {
            this.child = child;
            this.time = time;
            this.title = title;
            this.room = room;
        }
    }

    /** Строка тела виджета; color — цвет точки ребёнка или 0 (без точки); bold — заголовок дня. */
    public static final class Line {
        public final String text;
        public final int color;
        public final boolean bold;

        Line(String text, int color) {
            this(text, color, false);
        }

        Line(String text, int color, boolean bold) {
            this.text = text;
            this.color = color;
            this.bold = bold;
        }
    }

    /** «Ближайшее занятие»: when — «Сегодня 17:00», text — «Шахматы · Маша · каб. 12». */
    public static final class Next {
        public final String when;
        public final String text;
        public final int color;

        Next(String when, String text, int color) {
            this.when = when;
            this.text = text;
            this.color = color;
        }
    }

    /** «Сегодня, 9 декабря (ср)». */
    public static String title(LocalDate date) {
        return "Сегодня, " + date.getDayOfMonth() + " " + MONTHS[date.getMonthValue() - 1]
            + " (" + WEEKDAYS[date.getDayOfWeek().getValue() - 1] + ")";
    }

    /** «Сегодня», «Завтра» или «Пт, 11 декабря». */
    public static String dayName(LocalDate date, LocalDate today) {
        if (date.equals(today)) return "Сегодня";
        if (date.equals(today.plusDays(1))) return "Завтра";
        String wd = WEEKDAYS[date.getDayOfWeek().getValue() - 1];
        return Character.toUpperCase(wd.charAt(0)) + wd.substring(1) + ", " + date.getDayOfMonth() + " " + MONTHS[date.getMonthValue() - 1];
    }

    /** «Неделя, 9–15 декабря» или «Неделя, 28 декабря – 3 января». */
    public static String weekTitle(LocalDate today) {
        LocalDate end = today.plusDays(6);
        String last = end.getDayOfMonth() + " " + MONTHS[end.getMonthValue() - 1];
        if (end.getMonthValue() == today.getMonthValue()) return "Неделя, " + today.getDayOfMonth() + "–" + last;
        return "Неделя, " + today.getDayOfMonth() + " " + MONTHS[today.getMonthValue() - 1] + " – " + last;
    }

    static String hhmm(LocalDateTime now) {
        return String.format(java.util.Locale.ROOT, "%02d:%02d", now.getHour(), now.getMinute());
    }

    static List<Lesson> filter(List<Lesson> lessons, String cur) {
        List<Lesson> out = new ArrayList<>();
        for (Lesson l : lessons) if (cur.equals(ALL) || l.child.equals(cur)) out.add(l);
        return out;
    }

    static String lessonText(Lesson l, Child c, boolean showName) {
        StringBuilder s = new StringBuilder(l.title);
        if (showName && c != null) s.append(" · ").append(c.name);
        if (l.room != null && !l.room.isEmpty()) s.append(" · каб. ").append(l.room);
        return s.toString();
    }

    /**
     * Ближайшее занятие выбранного ребёнка: сегодня — только ещё не начавшиеся
     * (время занятия позже текущей минуты), затем следующие дни.
     */
    public static Next next(Days days, LocalDateTime now, String selection, List<Child> children) {
        LocalDate today = now.toLocalDate();
        String cur = effective(selection, children);
        boolean showName = cur.equals(ALL) && children.size() > 1;
        String time = hhmm(now);
        for (int i = 0; i < NEXT_HORIZON; i++) {
            LocalDate date = today.plusDays(i);
            List<Lesson> list = days.on(date);
            if (list == null) return i == 0 ? new Next(NO_DATA, "", 0) : new Next(NEXT_NONE, "", 0);
            for (Lesson l : filter(list, cur)) {
                if (i == 0 && l.time.compareTo(time) <= 0) continue;
                Child c = find(children, l.child);
                return new Next(dayName(date, today) + " " + l.time, lessonText(l, c, showName), c == null ? 0 : c.color);
            }
        }
        return new Next(NEXT_NONE, "", 0);
    }

    /** Когда «Ближайшее» сменится само: начало следующего сегодняшнего занятия (любого ребёнка) или null. */
    public static LocalDateTime nextChange(Days days, LocalDateTime now) {
        List<Lesson> list = days.on(now.toLocalDate());
        if (list == null) return null;
        String time = hhmm(now);
        String best = null;
        for (Lesson l : list) {
            if (l.time.compareTo(time) > 0 && (best == null || l.time.compareTo(best) < 0)) best = l.time;
        }
        if (best == null) return null;
        try {
            return now.toLocalDate().atTime(java.time.LocalTime.parse(best));
        } catch (java.time.format.DateTimeParseException e) {
            return null;
        }
    }

    /**
     * «Неделя»: сегодня и следующие 6 дней, только дни с занятиями. Заголовок дня — строка;
     * не помещается — последней строкой «и ещё N» (N — занятий).
     */
    public static List<Line> week(Days days, LocalDate today, String selection, List<Child> children) {
        List<Line> out = new ArrayList<>();
        if (days.on(today) == null) {
            out.add(new Line(NO_DATA, 0));
            return out;
        }
        String cur = effective(selection, children);
        boolean showName = cur.equals(ALL) && children.size() > 1;
        List<LocalDate> dates = new ArrayList<>();
        List<List<Lesson>> byDay = new ArrayList<>();
        int total = 0;
        int lines = 0;
        for (int i = 0; i < 7; i++) {
            LocalDate date = today.plusDays(i);
            List<Lesson> list = days.on(date);
            if (list == null) break;
            List<Lesson> shown = filter(list, cur);
            if (shown.isEmpty()) continue;
            dates.add(date);
            byDay.add(shown);
            total += shown.size();
            lines += 1 + shown.size();
        }
        if (total == 0) {
            out.add(new Line(WEEK_EMPTY, 0));
            return out;
        }
        int budget = lines <= MAX_WEEK_LINES ? MAX_WEEK_LINES : MAX_WEEK_LINES - 1;
        int shownCount = 0;
        for (int d = 0; d < dates.size() && budget >= 2; d++) {
            out.add(new Line(dayName(dates.get(d), today), 0, true));
            budget--;
            for (Lesson l : byDay.get(d)) {
                if (budget == 0) break;
                Child c = find(children, l.child);
                out.add(new Line(l.time + "  " + lessonText(l, c, showName), c == null ? 0 : c.color));
                budget--;
                shownCount++;
            }
        }
        if (shownCount < total) out.add(new Line("и ещё " + (total - shownCount), 0));
        return out;
    }

    static Child find(List<Child> children, String id) {
        for (Child c : children) if (c.id.equals(id)) return c;
        return null;
    }

    /** Выбор, которого больше нет (ребёнка удалили) или при одном ребёнке, — «все». */
    public static String effective(String selection, List<Child> children) {
        if (selection == null || children.size() <= 1) return ALL;
        return find(children, selection) == null ? ALL : selection;
    }

    /** Нажатие на кнопку ребёнка: все → первый → второй → … → все. */
    public static String next(String selection, List<Child> children) {
        if (children.size() <= 1) return ALL;
        String cur = effective(selection, children);
        if (cur.equals(ALL)) return children.get(0).id;
        for (int i = 0; i < children.size(); i++) {
            if (children.get(i).id.equals(cur)) return i + 1 < children.size() ? children.get(i + 1).id : ALL;
        }
        return ALL;
    }

    /** Надпись на кнопке выбора; null — кнопку не показывать (ребёнок один или детей нет). */
    public static String childLabel(String selection, List<Child> children) {
        if (children.size() <= 1) return null;
        String cur = effective(selection, children);
        return cur.equals(ALL) ? ALL_LABEL : find(children, cur).name;
    }

    /**
     * Строки занятий. lessons == null — данных на сегодня нет (приложение давно не открывали).
     */
    public static List<Line> lines(List<Lesson> lessons, String selection, List<Child> children) {
        List<Line> out = new ArrayList<>();
        if (lessons == null) {
            out.add(new Line(NO_DATA, 0));
            return out;
        }
        String cur = effective(selection, children);
        boolean showName = cur.equals(ALL) && children.size() > 1;
        List<Lesson> shown = new ArrayList<>();
        for (Lesson l : lessons) if (cur.equals(ALL) || l.child.equals(cur)) shown.add(l);
        if (shown.isEmpty()) {
            out.add(new Line(EMPTY, 0));
            return out;
        }
        int limit = shown.size() > MAX_LINES ? MAX_LINES - 1 : shown.size();
        for (int i = 0; i < limit; i++) {
            Lesson l = shown.get(i);
            Child c = find(children, l.child);
            out.add(new Line(l.time + "  " + lessonText(l, c, showName), c == null ? 0 : c.color));
        }
        if (limit < shown.size()) out.add(new Line("и ещё " + (shown.size() - limit), 0));
        return out;
    }
}
