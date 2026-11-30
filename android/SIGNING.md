# Подпись релизной сборки «Кружки» (Windows)

Ключ подписи создаёт и хранит владелец. Claude ключ не создаёт, пароли не видит и не хранит
(`CLAUDE.md`). Файлы ключа и паролей в репозиторий не попадают: `*.jks`, `*.keystore`,
`keystore.properties` перечислены в `.gitignore`.

> **Ключ нельзя терять.** Каждое обновление приложения в RuStore должно быть подписано тем же
> ключом. Сделайте две копии файла ключа на разных носителях (например, флешка и внешний диск),
> а пароль сохраните в менеджере паролей.

## 1. Что понадобится

**Android Studio** (бесплатно, developer.android.com/studio). После установки один раз откройте её
и пройдите мастер первого запуска — он скачает Android SDK.

Нужные программы после этого лежат здесь (если ставили в другие папки — путь к SDK показан
в Android Studio: **Settings → Languages & Frameworks → Android SDK**):

| Программа | Путь |
|---|---|
| `keytool.exe`, `jarsigner.exe` | `C:\Program Files\Android\Android Studio\jbr\bin\` |
| `apksigner.bat` | `%LOCALAPPDATA%\Android\Sdk\build-tools\<версия>\` (возьмите самую новую папку) |

Все команды ниже — для **«Командной строки»** (Пуск → `cmd`). Сначала задайте короткие имена,
подставив свою версию build-tools (например, `36.0.0`):

```
set JBR=C:\Program Files\Android\Android Studio\jbr\bin
set BT=%LOCALAPPDATA%\Android\Sdk\build-tools\36.0.0
```

## 2. Создать ключ (один раз)

Создайте папку для ключа, например `C:\kruzhka-key`, и перейдите в неё:

```
mkdir C:\kruzhka-key
cd /d C:\kruzhka-key
"%JBR%\keytool.exe" -genkeypair -v -keystore kruzhka-release.jks -alias kruzhka -keyalg RSA -keysize 4096 -validity 10000
```

Программа спросит:
1. **Пароль хранилища ключей** — придумайте надёжный, введите дважды (символы на экране не видны — так и задумано).
2. Имя и фамилию, организацию, подразделение, город, регион, код страны (`RU`) — эти данные будут
   видны в сертификате приложения.
3. Подтверждение — `да` (или `yes`).

Получится файл `C:\kruzhka-key\kruzhka-release.jks`. Сразу сделайте копии и сохраните пароль.

## 3. Подписать

### Вариант А (проще): подписать готовые файлы от Claude

Claude присылает два неподписанных файла:
- `app-release-unsigned.apk` — для установки на телефон и для RuStore;
- `app-release.aab` — если RuStore попросит формат AAB.

Положите их в `C:\kruzhka-key` и сверьте контрольную сумму с той, что Claude указал в отчёте:

```
certutil -hashfile app-release-unsigned.apk SHA256
certutil -hashfile app-release.aab SHA256
```

**APK** (файл уже выровнен, `zipalign` не нужен):

```
"%BT%\apksigner.bat" sign --ks kruzhka-release.jks --ks-key-alias kruzhka --out kruzhka-1.0.0.apk app-release-unsigned.apk
```

**AAB:**

```
"%JBR%\jarsigner.exe" -keystore kruzhka-release.jks -signedjar kruzhka-1.0.0.aab app-release.aab kruzhka
```

Пароль программы спросят сами — вводите его только в своей командной строке.

### Вариант Б: собрать подписанный релиз из проекта

Если проект собран у вас на компьютере (Node.js, Android SDK): создайте рядом с `android\build.gradle`
файл `android\keystore.properties`. В пути к ключу используйте прямые слэши `/`
(обратный слэш `\` в этом файле означает спецсимвол):

```
storeFile=C:/kruzhka-key/kruzhka-release.jks
storePassword=ПАРОЛЬ_ХРАНИЛИЩА
keyAlias=kruzhka
keyPassword=ПАРОЛЬ_КЛЮЧА
```

Затем `npm ci` и `npm run android:release`. Подписанные файлы появятся в
`android\app\build\outputs\apk\release\app-release.apk` и `android\app\build\outputs\bundle\release\app-release.aab`.
Файл `keystore.properties` в git не попадёт.

## 4. Проверить подпись

```
"%BT%\apksigner.bat" verify --verbose --print-certs kruzhka-1.0.0.apk
```

Должно быть `Verified using v2 scheme (APK Signature Scheme v2): true` и данные вашего сертификата.
Строку `Signer #1 certificate SHA-256 digest` может запросить RuStore — её можно публиковать,
это не секрет. Сам файл ключа и пароль никому не передавайте, в том числе Claude.

Можно прислать Claude **вывод этой команды** (в нём нет пароля) — он сверит, что подпись в порядке.

## 5. Установить на телефон

Перекиньте `kruzhka-1.0.0.apk` на телефон (кабель, мессенджер «себе», облако) и откройте файл.
MagicOS попросит разрешить установку из этого источника — разрешите для приложения, через которое
открываете файл. После установки это разрешение можно выключить.
