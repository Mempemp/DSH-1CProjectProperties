# 0.15.16

## Движок проверок 0.4.7: 228 правил вместо 210

Плагин привозит движок `bsl-analyzer` `0.4.7` (было `0.4.3`): sha256
`15487b174cb13e334f3daffeeabbdaa3fe4e74735eecafb6f26ed294a36b3b95`, 81 305 088 байт. Ровно тот же
файл кладёт в `$DSH_HOME/bsl-analyzer` установщик, поэтому проверка байтов проходит с первого раза и
ничего не докачивается из сети.

Каталог правил переснят с нового движка: `228` правил, из них 18 новых, ни одно старое не исчезло.
Новые правила — про формы и обработчики (`FormEventHandlerDirective`, `UnboundFormEventHandler`,
`AtClientAtServerFormMethod`, `FormDataHasNoMetadataMethod`), запросы (`QueryConditionWithoutIndex`,
`QueryOrderByDocumentDate`, `UnknownQueryFunction`, `UnavailableAliasInQuery`,
`RegisterRecorderFieldInQuery`, `LocalCallWithQueryInCycle`) и запись объектов
(`ObjectModifiedInOnWrite`, `PostingWhileDataExchangeLoading`). Описания у них разложены на блоки
так же, как у прежних: заголовок, абзац, пункт, пример кода.

## Набор проверок

Правила, выключенные в наборе «Рекомендуемый», пополнились одним: `MultilingualStringHasEmptyTranslation`
(объявленный язык с пустым переводом) — та же линия, что и у остальных мультиязычных проверок.
Итого включено 217 из 228, выключено 11. Файл-первоисточник `lib/bsl-checks/presets/recommended.md`
обновлён: дата, версия движка, счётчики по категориям, новые правила расставлены по разделам.

## Совместимость

Ядро — `0.2.2-rc.5`. Пир `@deepseek-ai/cordis` — `^4.1.0`, мёртвый пир `cordis` (`^4.0.0-rc.7`) из
манифеста убран ещё в `0.15.15`. На ядро (`@deepseek-ai/dsh*`) пиров у плагина нет: гейт хоста его
не проверяет.

## Проверено

`node test/bsl-checks.smoke.mjs` — все проверки прошли: каталог 228 правил, 11 категорий, уровни из
анализатора, набор из 11 выключенных правил, состояние знает про каталог, окно правил получает
описания блоками.
