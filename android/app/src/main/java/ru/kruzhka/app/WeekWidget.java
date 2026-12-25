package ru.kruzhka.app;

/**
 * Виджет «Неделя» (4×3), решение 122. Всё общее — в LessonsWidget; приёмник открыт по той же
 * причине (решение 109) и принимает только системные события виджета.
 */
public class WeekWidget extends LessonsWidget {
    @Override
    int kind() {
        return KIND_WEEK;
    }
}
