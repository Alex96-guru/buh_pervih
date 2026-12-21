#!/usr/bin/env bash
set -euo pipefail
set +x

if [[ $(id -u) -ne 0 ]]; then
  printf '%s\n' 'Запустите скрипт от root на VPS.' >&2
  exit 1
fi

umask 077
read -r -s -p 'Пароль приложения Яндекс Почты: ' smtp_app_password
printf '\n'
if [[ -z $smtp_app_password ]]; then
  printf '%s\n' 'Пустой пароль не сохранён.' >&2
  exit 1
fi
read -r -p 'Адрес Ольги для уведомлений: ' olga_email
if [[ ! $olga_email =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
  unset smtp_app_password
  printf '%s\n' 'Некорректный адрес. Конфигурация не изменена.' >&2
  exit 1
fi

install -d -o root -g root -m 0700 /etc/buh-pervih
temp_secret=$(mktemp /etc/buh-pervih/.smtp-password.XXXXXX)
trap 'rm -f -- "$temp_secret"; unset smtp_app_password' EXIT
printf '%s' "$smtp_app_password" > "$temp_secret"
unset smtp_app_password
chown root:root "$temp_secret"
chmod 0600 "$temp_secret"
mv -f -- "$temp_secret" /etc/buh-pervih/smtp-password

cat > /etc/buh-pervih/mail.env <<MAIL_ENV
MAIL_PROVIDER=smtp
MAIL_DELIVERY_ENABLED=false
SMTP_HOST=smtp.yandex.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=Buhpervih@yandex.ru
MAIL_FROM="Бухгалтерия Первых <Buhpervih@yandex.ru>"
OLGA_NOTIFICATION_EMAIL=$olga_email
MAIL_ENV
unset olga_email
chown root:root /etc/buh-pervih/mail.env
chmod 0600 /etc/buh-pervih/mail.env

install -d -o root -g root -m 0755 /etc/systemd/system/buh-pervih.service.d
cat > /etc/systemd/system/buh-pervih.service.d/mail.conf <<'SYSTEMD_UNIT'
[Service]
EnvironmentFile=/etc/buh-pervih/mail.env
LoadCredential=smtp-password:/etc/buh-pervih/smtp-password
SYSTEMD_UNIT
chmod 0644 /etc/systemd/system/buh-pervih.service.d/mail.conf
systemctl daemon-reload
systemctl restart buh-pervih.service
printf '%s\n' 'SMTP_CONFIGURED_DELIVERY_DISABLED'
