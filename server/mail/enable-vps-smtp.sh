#!/usr/bin/env bash
set -euo pipefail
if [[ $(id -u) -ne 0 ]]; then
  printf '%s\n' 'Запустите скрипт от root на VPS.' >&2
  exit 1
fi
if ! grep -qx 'MAIL_PROVIDER=smtp' /etc/buh-pervih/mail.env ||
   ! grep -qx 'MAIL_DELIVERY_ENABLED=false' /etc/buh-pervih/mail.env; then
  printf '%s\n' 'SMTP не настроен или отправка уже включена.' >&2
  exit 1
fi
printf 'MAIL_DELIVERY_START_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> /etc/buh-pervih/mail.env
sed -i 's/^MAIL_DELIVERY_ENABLED=false$/MAIL_DELIVERY_ENABLED=true/' /etc/buh-pervih/mail.env
chmod 0600 /etc/buh-pervih/mail.env
systemctl restart buh-pervih.service
printf '%s\n' 'SMTP_DELIVERY_ENABLED'
