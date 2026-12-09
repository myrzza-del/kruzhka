package ru.kruzhka.app;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * Что показывает виджет «Занятия на сегодня» (решение 108). Без зависимостей от Android —
 * проверяется тестом tests/android/widget-model.test.mjs.
 */
public final class WidgetModel {
    private WidgetModel() {}

    /** Сколько строк занятий помещается; остальное — «и ещё N». */
    public static final int MAX_LINES = 5;
    public static final String ALL = "";
    public static final String ALL_LABEL = "Все дети";
    public static final String NO_DATA = "Откройте Кружку, чтобы показать занятия";
    public static final String EMPTY = "Сегодня занятий нет";

    private static final String[] MONTHS = {
        "января", "февраля", "марта", "апреля", "мая", "июня",
        "июля", "августа", "сентября", "октября", "ноября", "декабря",
    };
    private static final String[] WEEKDAYS = { "пн", "вт", "ср", "чт", "пт", "сб", "вс" };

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

    /** Строка тела виджета; color — цвет точки ребёнка или 0 (без точки). */
    public static final class Line {
        public final String text;
        public final int color;

        Line(String text, int color) {
            this.text = text;
            this.color = color;
        }
    }

    /** «Сегодня, 9 декабря (ср)». */
    public static String title(LocalDate date) {
        return "Сегодня, " + date.getDayOfMonth() + " " + MONTHS[date.getMonthValue() - 1]
            + " (" + WEEKDAYS[date.getDayOfWeek().getValue() - 1] + ")";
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
            StringBuilder s = new StringBuilder(l.time).append("  ").append(l.title);
            if (showName && c != null) s.append(" · ").append(c.name);
            if (l.room != null && !l.room.isEmpty()) s.append(" · каб. ").append(l.room);
            out.add(new Line(s.toString(), c == null ? 0 : c.color));
        }
        if (limit < shown.size()) out.add(new Line("и ещё " + (shown.size() - limit), 0));
        return out;
    }
}
