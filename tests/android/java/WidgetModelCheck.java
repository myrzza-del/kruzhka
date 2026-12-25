import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.Map;
import java.util.Arrays;
import java.util.List;
import ru.kruzhka.app.WidgetModel;
import ru.kruzhka.app.WidgetModel.Child;
import ru.kruzhka.app.WidgetModel.Lesson;
import ru.kruzhka.app.WidgetModel.Line;
import ru.kruzhka.app.WidgetModel.Next;

/** Печатает результаты WidgetModel построчно «ключ=значение»; проверяет widget-model.test.mjs. */
public class WidgetModelCheck {
    static void out(String key, Object value) {
        System.out.println(key + "=" + value);
    }

    static String join(List<Line> lines) {
        StringBuilder s = new StringBuilder();
        for (Line l : lines) s.append(s.length() > 0 ? " | " : "").append(l.bold ? "**" : "").append(l.color == 0 ? "" : "#" + Integer.toHexString(l.color) + " ").append(l.text);
        return s.toString();
    }

    static String next(Next n) {
        return n.when + " / " + n.text + (n.color == 0 ? "" : " / #" + Integer.toHexString(n.color));
    }

    /** Данные на 14 дней с 9 декабря 2026 (ср). */
    static Map<LocalDate, List<Lesson>> fortnight() {
        Map<LocalDate, List<Lesson>> m = new HashMap<>();
        LocalDate from = LocalDate.of(2026, 12, 9);
        for (int i = 0; i < 14; i++) m.put(from.plusDays(i), new java.util.ArrayList<>());
        return m;
    }

    public static void main(String[] args) {
        List<Child> two = Arrays.asList(new Child("m", "Маша", 0xff283593), new Child("p", "Петя", 0xff2e7d32));
        List<Child> one = Arrays.asList(new Child("m", "Маша", 0xff283593));
        List<Lesson> today = Arrays.asList(
            new Lesson("p", "15:30", "Футбол", ""),
            new Lesson("m", "17:00", "Шахматы", "12"));
        out("title", WidgetModel.title(LocalDate.of(2026, 12, 9)));
        out("title2", WidgetModel.title(LocalDate.of(2027, 1, 3)));
        out("next-all", WidgetModel.next("", two));
        out("next-m", WidgetModel.next("m", two));
        out("next-p", WidgetModel.next("p", two));
        out("next-gone", WidgetModel.next("x", two));
        out("next-one", WidgetModel.next("", one));
        out("label-all", WidgetModel.childLabel("", two));
        out("label-m", WidgetModel.childLabel("m", two));
        out("label-gone", WidgetModel.childLabel("x", two));
        out("label-one", WidgetModel.childLabel("m", one));
        out("lines-all", join(WidgetModel.lines(today, "", two)));
        out("lines-m", join(WidgetModel.lines(today, "m", two)));
        out("lines-one", join(WidgetModel.lines(Arrays.asList(new Lesson("m", "17:00", "Шахматы", "")), "", one)));
        out("lines-empty-m", join(WidgetModel.lines(Arrays.asList(new Lesson("p", "15:30", "Футбол", "")), "m", two)));
        out("lines-none", join(WidgetModel.lines(null, "", two)));
        Lesson[] many = new Lesson[7];
        for (int i = 0; i < 7; i++) many[i] = new Lesson("m", "1" + i + ":00", "К" + i, "");
        out("lines-many", join(WidgetModel.lines(Arrays.asList(many), "m", two)));
        out("lines-markup", join(WidgetModel.lines(Arrays.asList(new Lesson("m", "17:00", "<b>Шахматы</b>", "")), "m", two)));
    
        // ---- решение 122: «Ближайшее занятие» 2×1 ----
        Map<LocalDate, List<Lesson>> d = fortnight();
        d.put(LocalDate.of(2026, 12, 9), Arrays.asList(new Lesson("p", "15:30", "Футбол", ""), new Lesson("m", "17:00", "Шахматы", "12")));
        d.put(LocalDate.of(2026, 12, 10), Arrays.asList(new Lesson("m", "15:00", "Хор", "")));
        d.put(LocalDate.of(2026, 12, 14), Arrays.asList(new Lesson("p", "16:00", "Бассейн", "")));
        WidgetModel.Days days = d::get;
        out("next-morning", next(WidgetModel.next(days, LocalDateTime.of(2026, 12, 9, 9, 0), "", two)));
        out("next-at-start", next(WidgetModel.next(days, LocalDateTime.of(2026, 12, 9, 15, 30), "", two)));
        out("next-evening", next(WidgetModel.next(days, LocalDateTime.of(2026, 12, 9, 17, 0), "", two)));
        out("next-p-evening", next(WidgetModel.next(days, LocalDateTime.of(2026, 12, 9, 17, 0), "p", two)));
        out("nextl-one", next(WidgetModel.next(days, LocalDateTime.of(2026, 12, 9, 9, 0), "", one)));
        out("next-none", next(WidgetModel.next(fortnight()::get, LocalDateTime.of(2026, 12, 9, 9, 0), "", two)));
        out("next-nodata", next(WidgetModel.next(new HashMap<LocalDate, List<Lesson>>()::get, LocalDateTime.of(2026, 12, 9, 9, 0), "", two)));
        out("next-markup", next(WidgetModel.next(Map.of(LocalDate.of(2026, 12, 9), Arrays.asList(new Lesson("m", "18:00", "<b>Хор</b>", "")))::get, LocalDateTime.of(2026, 12, 9, 9, 0), "m", two)));
        out("change-morning", WidgetModel.nextChange(days, LocalDateTime.of(2026, 12, 9, 9, 0)));
        out("change-1600", WidgetModel.nextChange(days, LocalDateTime.of(2026, 12, 9, 16, 0)));
        out("change-evening", WidgetModel.nextChange(days, LocalDateTime.of(2026, 12, 9, 17, 0)));
        // ---- решение 122: «Неделя» 4×3 ----
        LocalDate wed = LocalDate.of(2026, 12, 9);
        out("week-title", WidgetModel.weekTitle(wed));
        out("week-title2", WidgetModel.weekTitle(LocalDate.of(2026, 12, 28)));
        out("day-names", WidgetModel.dayName(wed, wed) + " | " + WidgetModel.dayName(wed.plusDays(1), wed) + " | " + WidgetModel.dayName(wed.plusDays(2), wed));
        out("week-all", join(WidgetModel.week(days, wed, "", two)));
        out("week-m", join(WidgetModel.week(days, wed, "m", two)));
        out("week-empty", join(WidgetModel.week(fortnight()::get, wed, "", two)));
        out("week-nodata", join(WidgetModel.week(new HashMap<LocalDate, List<Lesson>>()::get, wed, "", two)));
        Map<LocalDate, List<Lesson>> busy = fortnight();
        for (int i = 0; i < 7; i++) busy.put(wed.plusDays(i), Arrays.asList(new Lesson("m", "10:00", "А" + i, ""), new Lesson("m", "12:00", "Б" + i, "")));
        out("week-many", join(WidgetModel.week(busy::get, wed, "m", two)));
        // Ровно 7 строк — всё помещается, без «и ещё».
        Map<LocalDate, List<Lesson>> fit = fortnight();
        fit.put(wed, Arrays.asList(new Lesson("m", "10:00", "А", ""), new Lesson("m", "11:00", "Б", "")));
        fit.put(wed.plusDays(3), Arrays.asList(new Lesson("m", "10:00", "В", ""), new Lesson("m", "11:00", "Г", ""), new Lesson("m", "12:00", "Д", "")));
        out("week-fit", join(WidgetModel.week(fit::get, wed, "m", two)));
        // Дальше 7 дней «Неделя» не смотрит.
        out("week-8th", join(WidgetModel.week(Map.of(wed, new java.util.ArrayList<Lesson>(), wed.plusDays(7), Arrays.asList(new Lesson("m", "10:00", "А", "")))::get, wed, "m", two)));
    }
}
