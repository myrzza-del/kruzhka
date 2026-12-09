package ru.kruzhka.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Свой плагин регистрируется до запуска моста (решение 108: виджет).
        registerPlugin(WidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
