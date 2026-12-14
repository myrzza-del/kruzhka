# Кружка Free 1.0

Приложение для родителей: дети, кружки, занятия и оплаты. Работает без интернета, данные хранятся только на телефоне.

- `web/` — само приложение (HTML, CSS, JavaScript без сборщика);
- `android/` — оболочка Android (Capacitor), готовая к сборке в Android Studio;
- `tests/` — тесты, `store/` — материалы для RuStore, `requirements/` — требования.

## Как собрать release APK в Android Studio

Node.js не нужен: модули Capacitor (`android/vendor`) и готовые веб-файлы
(`android/app/src/main/assets/public`) уже лежат в репозитории.

1. Скачайте проект с GitHub (ветка `main`): **Code → Download ZIP** и распакуйте, или `git clone`.
2. Android Studio → **Open** → выберите папку **`android`** (не корень проекта). Дождитесь окончания
   синхронизации Gradle (полоса внизу окна). Первый раз она скачает нужные файлы, это несколько минут.
3. Подпись — один из двух способов:
   - **через мастер:** **Build → Generate Signed App Bundle or APK → APK → Next**. Укажите
     `kruzhka-release.jks`, пароль хранилища, alias `kruzhka`, пароль ключа. **Next** → вариант
     **release** → **Create**. Галочку «Remember passwords» лучше не ставить;
   - **через файл:** скопируйте `android/keystore.properties.example` в `android/keystore.properties`
     и заполните его (путь к ключу — с прямыми слэшами `/`). Затем **Build → Generate App Bundles
     or APKs → Generate APKs** с выбранным вариантом release (**Build → Select Build Variant**)
     или в терминале Android Studio: `gradlew.bat assembleRelease`.
4. Готовый файл: `android/app/release/app-release.apk` (мастер) или
   `android/app/build/outputs/apk/release/app-release.apk` (через файл).
5. Проверьте подпись (подробно — `android/SIGNING.md`, раздел 4):
   `apksigner verify --verbose --print-certs app-release.apk` — должен быть ваш сертификат,
   а не `CN=Android Debug`.

Ключ (`*.jks`, `*.keystore`) и `keystore.properties` в git не попадают (`.gitignore`). Без ключа
release-сборка останавливается с сообщением «Создайте keystore.properties по образцу
keystore.properties.example» — debug-ключом релиз не подписывается.

## Для разработки

```
npm ci
npm test               # unit и e2e в Chromium (Playwright)
npm run android:sync   # обновить assets/public и android/vendor после правок web/
npm run android:debug  # отладочный APK
npm run test:android   # проверки APK и манифеста
```

После любых правок в `web/` выполните `npm run android:sync` и закоммитьте изменения в `android/`:
тест сверяет `assets/public` с `web/`.
