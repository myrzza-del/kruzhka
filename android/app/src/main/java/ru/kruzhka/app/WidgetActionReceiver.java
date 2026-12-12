package ru.kruzhka.app;

import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Нажатие на имя ребёнка в виджете (решение 109). Закрытый приёмник: другие приложения
 * сюда ничего прислать не могут, приходит только PendingIntent самого виджета.
 */
public class WidgetActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!LessonsWidget.ACTION_NEXT_CHILD.equals(intent.getAction())) return;
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        LessonsWidget.nextChild(context, id);
    }
}
