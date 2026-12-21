# SMTP Яндекс Почты: подключение на VPS

Проверено по официальным материалам Яндекса 21.12.2026. Приложение использует только исходящий SMTP через Nodemailer, без IMAP и POP3. Основной поставщик — `smtp`, адаптер Unisender Go остаётся альтернативой.

## Условия Яндекса

- Для исходящей почты Яндекс указывает `smtp.yandex.ru`, SSL/TLS и порт `465`; нужен полный адрес ящика и пароль приложения. В кабинете Почты должна быть включена опция «Пароли приложений и OAuth-токены» для почтовых клиентов. Официальная инструкция содержит отдельный сценарий «Настроить только отправку по протоколу SMTP».
- Новый пароль приложения может начать действовать через **2–3 часа**. Ошибка аутентификации вскоре после создания не означает, что нужно повторно вводить или раскрывать пароль.
- Для личного ящика `@yandex.ru` указан лимит до **300 получателей в сутки через SMTP**. Яндекс отдельно предупреждает, что личные ящики не предназначены для регулярной рабочей переписки и шаблонных писем: отправку могут заблокировать раньше лимита. Это реальный риск для уведомлений сайта. При блокировке понадобится поддержка Яндекса либо почта для бизнеса/другой поставщик.
- Адрес отправителя должен принадлежать ящику, который авторизуется на SMTP; в противном случае Яндекс может отклонить письмо.

Источники: [настройка только SMTP](https://www.yandex.ru/support/yandex-360/business/mail/ru/mail-clients/others), [пароли приложений](https://yandex.ru/support/id/ru/authorization/app-passwords.html), [лимиты и ограничения](https://www.yandex.ru/support/yandex-360/customers/mail/ru/web/letter/create/send-many-letters), [ошибка адреса отправителя](https://www.yandex.ru/support/yandex-360/customers/mail/ru/mail-clients/mail-clients-troubleshooting), [SMTP Nodemailer](https://nodemailer.com/smtp).

## Шаг 1. Ввод пароля приложения на VPS

Подключитесь из PowerShell на вашем компьютере:

```powershell
ssh -i "$env:USERPROFILE\.ssh\id_ed25519_buh_pervih_vps" -o IdentitiesOnly=yes root@89.108.83.235
```

Выполните **на VPS**, после установки релиза с SMTP-адаптером:

```bash
bash /opt/buh-pervih/server/mail/configure-vps-smtp.sh
```

Скрипт скрыто запросит пароль приложения и отдельно адрес Ольги для уведомлений. Вводите пароль в приглашение `Пароль приложения Яндекс Почты:`, не вставляйте его в строку команды. Скрипт выключает трассировку команд, записывает пароль без перевода строки в `/etc/buh-pervih/smtp-password` с правами `0600 root:root`, а сервис получает его через существующий механизм systemd `LoadCredential`. В `/etc/buh-pervih/mail.env` находятся только несекретные параметры:

```text
MAIL_PROVIDER=smtp
MAIL_DELIVERY_ENABLED=false
SMTP_HOST=smtp.yandex.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=Buhpervih@yandex.ru
MAIL_FROM="Бухгалтерия Первых <Buhpervih@yandex.ru>"
OLGA_NOTIFICATION_EMAIL=<введённый адрес Ольги>
```

Скрипт перезапустит сервис, но оставит отправку приложением **выключенной**. Пароль не попадает в историю команд, GitHub, аргументы процесса и технические логи. Не запускайте `cat` для файла пароля, не включайте `set -x` и не присылайте пароль в чат. Проверить права без вывода содержимого:

```bash
stat -c '%a %U %G' /etc/buh-pervih/smtp-password
systemctl is-active buh-pervih.service
curl -fsS https://buh-pervih.ru/api/health
```

Ожидаемые права: `600 root root`. Если понадобится смена пароля, создайте новый пароль приложения в Яндексе и повторите запуск скрипта. Старый пароль отзовите после успешной проверки нового.

## Шаг 2. Проверка SMTP без отправки письма

Команда проверяет DNS, TLS и авторизацию, **не отправляя письмо**. Она выводит только `SMTP_READY` или безопасный код ошибки:

```bash
systemd-run --quiet --wait --collect --pipe \
  -p User=buhapp \
  -p WorkingDirectory=/opt/buh-pervih \
  -p EnvironmentFile=/etc/buh-pervih/mail.env \
  -p EnvironmentFile=/etc/buh-pervih/tochka.env \
  -p LoadCredential=smtp-password:/etc/buh-pervih/smtp-password \
  /usr/bin/node server/mail/verify-smtp.mjs
```

При ошибке авторизации сразу после создания пароля подождите до 2–3 часов и повторите проверку. Не отключайте проверку TLS-сертификатов.

## Шаг 3. Одно контрольное письмо

Только после согласования адреса получателя замените `СОГЛАСОВАННЫЙ_АДРЕС` в команде. Она отправляет ровно одно нейтральное письмо без данных клиентов и ссылок восстановления:

```bash
systemd-run --quiet --wait --collect --pipe \
  -p User=buhapp \
  -p WorkingDirectory=/opt/buh-pervih \
  -p EnvironmentFile=/etc/buh-pervih/mail.env \
  -p EnvironmentFile=/etc/buh-pervih/tochka.env \
  -p LoadCredential=smtp-password:/etc/buh-pervih/smtp-password \
  /usr/bin/node server/mail/send-smoke.mjs СОГЛАСОВАННЫЙ_АДРЕС
```

`SMTP_TEST_ACCEPTED` означает, что SMTP-сервер принял письмо; получение в папке «Входящие» проверьте самостоятельно. Не подставляйте адрес клиента для контрольного письма.

## Шаг 4. Включение уведомлений после проверки

После подтверждения получения контрольного письма можно включить отправку:

```bash
bash /opt/buh-pervih/server/mail/enable-vps-smtp.sh
```

Скрипт ставит время начала отправки и не рассылает накопленные до включения уведомления клиентам. С этого момента новые заявки отправляются Ольге, изменения статусов — владельцам заказов, а восстановление оплаченных инструкций работает по одноразовой ссылке. Очередь повторяет неудачные попытки. Если Яндекс заблокирует автоматическую отправку, выключите её, изменив `MAIL_DELIVERY_ENABLED=true` на `false` в `/etc/buh-pervih/mail.env` и перезапустив сервис; не предпринимайте частые попытки авторизации во время блокировки.

`TOCHKA_PAYMENTS_ENABLED=false` и `TOCHKA_INSTRUCTION_PAYMENTS_ENABLED=false` остаются в банковском файле. Настройка SMTP не меняет эти флаги и не регистрирует production-вебхук.
