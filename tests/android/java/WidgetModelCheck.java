import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import ru.kruzhka.app.WidgetModel;
import ru.kruzhka.app.WidgetModel.Child;
import ru.kruzhka.app.WidgetModel.Lesson;
import ru.kruzhka.app.WidgetModel.Line;

/** Печатает результаты WidgetModel построчно «ключ=значение»; проверяет widget-model.test.mjs. */
public class WidgetModelCheck {
    static void out(String key, Object value) {
        System.out.println(key + "=" + value);
    }

    static String join(List<Line> lines) {
        StringBuilder s = new StringBuilder();
        for (Line l : lines) s.append(s.length() > 0 ? " | " : "").append(l.color == 0 ? "" : "#" + Integer.toHexString(l.color) + " ").append(l.text);
        return s.toString();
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
    }
}
