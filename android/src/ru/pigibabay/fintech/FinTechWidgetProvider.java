package ru.pigibabay.fintech;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

/**
 * Виджет «+ / −» на рабочий стол Android: нажатие на «+» открывает FinTech
 * и форму новой операции-дохода, на «−» — новой операции-расхода.
 */
public class FinTechWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_NEW = "ru.pigibabay.fintech.action.NEW_OPERATION";
    public static final String EXTRA_TYPE = "optype";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int i = 0; i < appWidgetIds.length; i++) {
            appWidgetManager.updateAppWidget(appWidgetIds[i], buildViews(context, appWidgetIds[i]));
        }
    }

    static RemoteViews buildViews(Context context, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.fintech_widget);
        views.setOnClickPendingIntent(R.id.widget_income, pending(context, "income", appWidgetId * 2));
        views.setOnClickPendingIntent(R.id.widget_expense, pending(context, "expense", appWidgetId * 2 + 1));
        return views;
    }

    private static PendingIntent pending(Context context, String type, int requestCode) {
        Intent i = new Intent(context, MainActivity.class);
        i.setAction(ACTION_NEW);
        i.putExtra(EXTRA_TYPE, type);
        i.setData(Uri.parse("fintech://new/" + type));
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(context, requestCode, i, flags);
    }
}
