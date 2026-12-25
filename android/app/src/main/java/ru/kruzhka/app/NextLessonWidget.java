package ru.kruzhka.app;

/**
 * Виджет «Ближайшее занятие» (2×1), решение 122. Всё общее — в LessonsWidget; приёмник открыт по той же
 * причине (решение 109) и принимает только системные события виджета.
 */
public class NextLessonWidget extends LessonsWidget {
    @Override
    int kind() {
        return KIND_NEXT;
    }
}
