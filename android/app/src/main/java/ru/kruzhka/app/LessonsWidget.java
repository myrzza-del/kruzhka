package ru.kruzhka.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Виджет «Занятия на сегодня» (решение 108): занятия выбранного ребёнка или всех детей,
 * нажатие на имя переключает ребёнка, нажатие на остальное открывает приложение.
 * Данные приходят из приложения (WidgetPlugin) на 14 дней вперёд; сегодняшний день
 * виджет выбирает сам. Сети и разрешений не нужно.
 *
 * Приёмник открыт (exported="true") — иначе часть оболочек, в том числе на телефоне
 * владельца (MagicOS), не показывает виджет в списке (решение 109). Поэтому здесь
 * обрабатываются только системные события виджета; нажатие на имя ребёнка приходит
 * в закрытый WidgetActionReceiver.
 */
public class LessonsWidget extends AppWidgetProvider {
    static final String PREFS = "kruzhka_widget";
    static final String KEY_DATA = "data";
    static final String ACTION_NEXT_CHILD = "ru.kruzhka.app.WIDGET_NEXT_CHILD";

    /** Перерисовать все виджеты (после новых данных из приложения). */
    public static void updateAll(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, LessonsWidget.class));
        for (int id : ids) render(context, mgr, id);
        scheduleMidnight(context, ids);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) render(context, mgr, id);
        scheduleMidnight(context, mgr.getAppWidgetIds(new ComponentName(context, LessonsWidget.class)));
    }

    /** Нажатие на имя ребёнка (из WidgetActionReceiver): следующий ребёнок по кругу. */
    static void nextChild(Context context, int id) {
        SharedPreferences prefs = prefs(context);
        List<WidgetModel.Child> children = children(readData(prefs));
        String next = WidgetModel.next(prefs.getString(selKey(id), WidgetModel.ALL), children);
        prefs.edit().putString(selKey(id), next).apply();
        render(context, AppWidgetManager.getInstance(context), id);
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        SharedPreferences.Editor e = prefs(context).edit();
        for (int id : ids) e.remove(selKey(id));
        e.apply();
    }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String selKey(int id) {
        return "sel_" + id;
    }

    static JSONObject readData(SharedPreferences prefs) {
        String raw = prefs.getString(KEY_DATA, null);
        if (raw == null) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return null;
        }
    }

    static List<WidgetModel.Child> children(JSONObject data) {
        List<WidgetModel.Child> out = new ArrayList<>();
        JSONArray arr = data == null ? null : data.optJSONArray("children");
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject c = arr.optJSONObject(i);
            if (c == null) continue;
            int color;
            try {
                color = Color.parseColor(c.optString("color", "#5f6368"));
            } catch (IllegalArgumentException e) {
                color = Color.GRAY;
            }
            out.add(new WidgetModel.Child(c.optString("id"), c.optString("name"), color));
        }
        return out;
    }

    /** Занятия на дату или null, если на эту дату данных нет. */
    static List<WidgetModel.Lesson> lessons(JSONObject data, LocalDate date) {
        JSONObject days = data == null ? null : data.optJSONObject("days");
        JSONArray arr = days == null ? null : days.optJSONArray(date.toString());
        if (arr == null) return null;
        List<WidgetModel.Lesson> out = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject l = arr.optJSONObject(i);
            if (l == null) continue;
            out.add(new WidgetModel.Lesson(l.optString("child"), l.optString("time"), l.optString("title"), l.optString("room")));
        }
        return out;
    }

    static void render(Context context, AppWidgetManager mgr, int id) {
        SharedPreferences prefs = prefs(context);
        JSONObject data = readData(prefs);
        List<WidgetModel.Child> children = children(data);
        String sel = prefs.getString(selKey(id), WidgetModel.ALL);
        LocalDate today = LocalDate.now();

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_lessons);
        views.setTextViewText(R.id.widget_title, WidgetModel.title(today));

        // Текст из приложения ставится как обычный текст: разметка в названиях не работает.
        SpannableStringBuilder body = new SpannableStringBuilder();
        for (WidgetModel.Line line : WidgetModel.lines(lessons(data, today), sel, children)) {
            if (body.length() > 0) body.append('\n');
            if (line.color != 0) {
                int start = body.length();
                body.append("● ");
                body.setSpan(new ForegroundColorSpan(line.color), start, start + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            body.append(line.text);
        }
        views.setTextViewText(R.id.widget_body, body);

        String label = WidgetModel.childLabel(sel, children);
        if (label == null) {
            views.setViewVisibility(R.id.widget_child, View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_child, View.VISIBLE);
            views.setTextViewText(R.id.widget_child, label);
            views.setContentDescription(R.id.widget_child, "Ребёнок: " + label + ". Нажмите, чтобы выбрать другого");
            Intent next = new Intent(context, WidgetActionReceiver.class)
                .setAction(ACTION_NEXT_CHILD)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            views.setOnClickPendingIntent(R.id.widget_child, PendingIntent.getBroadcast(
                context, id, next, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }

        Intent open = new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(WidgetPlugin.EXTRA_OPEN, "home");
        views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(
            context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        mgr.updateAppWidget(id, views);
    }

    /**
     * Перерисовка вскоре после полуночи, чтобы утром виджет показывал новый день.
     * Неточный будильник: разрешений не требует (решение 60 — точные не используются).
     */
    static void scheduleMidnight(Context context, int[] ids) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        Intent update = new Intent(context, LessonsWidget.class)
            .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        PendingIntent pi = PendingIntent.getBroadcast(context, -1, update,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (alarms == null) return;
        if (ids.length == 0) {
            alarms.cancel(pi);
            return;
        }
        long at = LocalDate.now().plusDays(1).atStartOfDay().plusMinutes(1)
            .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        alarms.set(AlarmManager.RTC, at, pi);
    }
}
