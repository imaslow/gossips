package org.your.gossips.gossipsapp.adapter.out.persistence.impl;

/**
 * SQL-алиасы вычисляемых колонок в jOOQ-выборках.
 * Алиас обязан совпадать с именем компонента целевого рекорда —
 * jOOQ мапит результат в рекорд по имени колонки.
 */
final class Aliases {

    /** Отображаемое имя: coalesce(profiles.display_name, username) под этим именем. */
    static final String DISPLAY_NAME = "displayName";

    /** Запрещающий конструктор — класс-хелдер констант алиасов. */
    private Aliases() {
    }
}
