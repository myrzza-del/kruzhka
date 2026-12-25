package ru.kruzhka.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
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
 * Виджеты Кружки (решения 108 и 122). Этот класс — «Занятия на сегодня» (3×2); его
 * наследники NextLessonWidget («Ближайшее занятие», 2×1) и WeekWidget («Неделя», 4×3)
 * отличаются только разметкой и тем, что показывают. Общее у всех: занятия выбранного
 * ребёнка или всех детей,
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

    static final int KIND_TODAY = 0;
    static final int KIND_NEXT = 1;
    static final int KIND_WEEK = 2;
    /** Классы виджетов по виду (индекс — KIND_*). */
    static final Class<?>[] PROVIDERS = { LessonsWidget.class, NextLessonWidget.class, WeekWidget.class };

    /** Вид виджета; наследники переопределяют. */
    int kind() {
        return KIND_TODAY;
    }

    static int[] ids(Context context, AppWidgetManager mgr, int kind) {
        return mgr.getAppWidgetIds(new ComponentName(context, PROVIDERS[kind]));
    }

    /** Перерисовать все виджеты всех размеров (после новых данных из приложения). */
    public static void updateAll(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        for (int kind = 0; kind < PROVIDERS.length; kind++) {
            int[] ids = ids(context, mgr, kind);
            for (int id : ids) render(context, mgr, id, kind);
            scheduleRefresh(context, kind, ids);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) render(context, mgr, id, kind());
        scheduleRefresh(context, kind(), ids(context, mgr, kind()));
    }

    /** Вид виджета по его номеру: по классу, который его показывает. */
    static int kindOf(AppWidgetManager mgr, int id) {
        AppWidgetProviderInfo info = mgr.getAppWidgetInfo(id);
        String cls = info == null || info.provider == null ? "" : info.provider.getClassName();
        for (int kind = 0; kind < PROVIDERS.length; kind++) if (PROVIDERS[kind].getName().equals(cls)) return kind;
        return KIND_TODAY;
    }

    /** Нажатие на имя ребёнка (из WidgetActionReceiver): следующий ребёнок по кругу. */
    static void nextChild(Context context, int id) {
        SharedPreferences prefs = prefs(context);
        List<WidgetModel.Child> children = children(readData(prefs));
        String next = WidgetModel.next(prefs.getString(selKey(id), WidgetModel.ALL), children);
        prefs.edit().putString(selKey(id), next).apply();
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        render(context, mgr, id, kindOf(mgr, id));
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

    /** Строки с точкой цвета ребёнка; заголовки дней — жирным. Текст из приложения — обычный текст. */
    static CharSequence body(List<WidgetModel.Line> lines) {
        SpannableStringBuilder body = new SpannableStringBuilder();
        for (WidgetModel.Line line : lines) {
            if (body.length() > 0) body.append('\n');
            if (line.color != 0) {
                int start = body.length();
                body.append("● ");
                body.setSpan(new ForegroundColorSpan(line.color), start, start + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            int start = body.length();
            body.append(line.text);
            if (line.bold) body.setSpan(new StyleSpan(Typeface.BOLD), start, body.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        return body;
    }

    static void render(Context context, AppWidgetManager mgr, int id, int kind) {
        SharedPreferences prefs = prefs(context);
        final JSONObject data = readData(prefs);
        List<WidgetModel.Child> children = children(data);
        String sel = prefs.getString(selKey(id), WidgetModel.ALL);
        LocalDateTime now = LocalDateTime.now();
        LocalDate today = now.toLocalDate();
        WidgetModel.Days days = (date) -> lessons(data, date);

        // Текст из приложения ставится как обычный текст: разметка в названиях не работает.
        RemoteViews views;
        if (kind == KIND_NEXT) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_next);
            WidgetModel.Next next = WidgetModel.next(days, now, sel, children);
            views.setTextViewText(R.id.widget_title, next.when);
            SpannableStringBuilder text = new SpannableStringBuilder();
            if (next.color != 0) {
                text.append("● ");
                text.setSpan(new ForegroundColorSpan(next.color), 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            text.append(next.text);
            views.setTextViewText(R.id.widget_body, text);
            views.setViewVisibility(R.id.widget_body, next.text.isEmpty() ? View.GONE : View.VISIBLE);
            views.setContentDescription(R.id.widget_root, "Ближайшее занятие: " + next.when + (next.text.isEmpty() ? "" : ", " + next.text));
        } else if (kind == KIND_WEEK) {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_week);
            views.setTextViewText(R.id.widget_title, WidgetModel.weekTitle(today));
            views.setTextViewText(R.id.widget_body, body(WidgetModel.week(days, today, sel, children)));
        } else {
            views = new RemoteViews(context.getPackageName(), R.layout.widget_lessons);
            views.setTextViewText(R.id.widget_title, WidgetModel.title(today));
            views.setTextViewText(R.id.widget_body, body(WidgetModel.lines(lessons(data, today), sel, children)));
        }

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
     * Перерисовка вскоре после полуночи, чтобы утром виджет показывал новый день, а у
     * «Ближайшего» — ещё и к началу следующего сегодняшнего занятия (решение 122).
     * Неточный будильник: разрешений не требует (решение 60 — точные не используются).
     */
    static void scheduleRefresh(Context context, int kind, int[] ids) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        Intent update = new Intent(context, PROVIDERS[kind])
            .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        PendingIntent pi = PendingIntent.getBroadcast(context, -1 - kind, update,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (alarms == null) return;
        if (ids.length == 0) {
            alarms.cancel(pi);
            return;
        }
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime at = now.toLocalDate().plusDays(1).atStartOfDay().plusMinutes(1);
        if (kind == KIND_NEXT) {
            final JSONObject data = readData(prefs(context));
            LocalDateTime change = WidgetModel.nextChange((date) -> lessons(data, date), now);
            if (change != null && change.isBefore(at)) at = change.plusSeconds(5);
        }
        alarms.set(AlarmManager.RTC, at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), pi);
    }
}
