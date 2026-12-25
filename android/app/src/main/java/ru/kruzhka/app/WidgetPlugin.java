package ru.kruzhka.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import java.util.List;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Свой плагин оболочки: приложение передаёт виджету занятия (решение 108), узнаёт, видит
 * ли Android виджет, и просит поставить его на главный экран (решение 110).
 * Данные остаются на телефоне — в настройках приложения (SharedPreferences).
 */
@CapacitorPlugin(name = "KruzhkaWidget")
public class WidgetPlugin extends Plugin {
    /** Не больше 256 КБ: на 14 дней занятий этого с запасом хватает. */
    static final int MAX_LENGTH = 256 * 1024;

    /** Метка намерения «открыть Главную» — её ставит виджет при нажатии (решение 112). */
    static final String EXTRA_OPEN = "ru.kruzhka.app.OPEN";

    @Override
    public void load() {
        // Холодный запуск из виджета: событие ждёт, пока приложение подпишется.
        if (getActivity() != null) handleOpen(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        // Приложение было свёрнуто: виджет возвращает его на Главную, а не на прежний раздел.
        handleOpen(intent);
    }

    private void handleOpen(Intent intent) {
        if (intent == null || !"home".equals(intent.getStringExtra(EXTRA_OPEN))) return;
        intent.removeExtra(EXTRA_OPEN);
        JSObject e = new JSObject();
        e.put("tab", "home");
        notifyListeners("open", e, true);
    }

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

    /** Имена видов для приложения (решение 122); индекс — LessonsWidget.KIND_*. */
    static final String[] KINDS = { "today", "next", "week" };

    static int kind(String name) {
        for (int i = 0; i < KINDS.length; i++) if (KINDS[i].equals(name)) return i;
        return LessonsWidget.KIND_TODAY;
    }

    /**
     * registered — Android знает виджет «Сегодня»; pinSupported — оболочка умеет ставить
     * виджет по запросу приложения; placed — сколько виджетов «Сегодня» на экране;
     * kinds — то же по каждому размеру: { today: {registered, placed}, next: …, week: … }.
     */
    @PluginMethod
    public void status(PluginCall call) {
        Context context = getContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        List<AppWidgetProviderInfo> installed = mgr.getInstalledProvidersForPackage(context.getPackageName(), null);
        JSObject kinds = new JSObject();
        for (int k = 0; k < KINDS.length; k++) {
            ComponentName cn = new ComponentName(context, LessonsWidget.PROVIDERS[k]);
            boolean registered = false;
            for (AppWidgetProviderInfo info : installed) if (cn.equals(info.provider)) registered = true;
            JSObject one = new JSObject();
            one.put("registered", registered);
            one.put("placed", mgr.getAppWidgetIds(cn).length);
            kinds.put(KINDS[k], one);
        }
        JSObject today = kinds.getJSObject("today");
        JSObject r = new JSObject();
        r.put("registered", today != null && today.optBoolean("registered"));
        r.put("pinSupported", mgr.isRequestPinAppWidgetSupported());
        r.put("placed", today == null ? 0 : today.optInt("placed"));
        r.put("kinds", kinds);
        call.resolve(r);
    }

    /** Просит оболочку поставить виджет нужного размера (kind: today, next, week); requested = false, если не умеет. */
    @PluginMethod
    public void pin(PluginCall call) {
        Context context = getContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        Class<?> provider = LessonsWidget.PROVIDERS[kind(call.getString("kind", "today"))];
        boolean requested = mgr.isRequestPinAppWidgetSupported()
            && mgr.requestPinAppWidget(new ComponentName(context, provider), null, null);
        JSObject r = new JSObject();
        r.put("requested", requested);
        call.resolve(r);
    }
}
