package ru.kruzhka.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Свой плагин оболочки: приложение передаёт виджету занятия (решение 108).
 * Данные остаются на телефоне — в настройках приложения (SharedPreferences).
 */
@CapacitorPlugin(name = "KruzhkaWidget")
public class WidgetPlugin extends Plugin {
    /** Не больше 256 КБ: на 14 дней занятий этого с запасом хватает. */
    static final int MAX_LENGTH = 256 * 1024;

    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.length() > MAX_LENGTH) {
            call.reject("Неверные данные виджета");
            return;
        }
        LessonsWidget.prefs(getContext()).edit().putString(LessonsWidget.KEY_DATA, data).apply();
        LessonsWidget.updateAll(getContext());
        call.resolve();
    }
}
