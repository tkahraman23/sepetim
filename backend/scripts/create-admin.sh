#!/usr/bin/env bash
set -euo pipefail

if [[ ! -t 0 || ! -t 1 ]]; then
  printf 'Bu komutu etkileşimli bir Ubuntu/WSL terminalinde çalıştır.\n' >&2
  exit 1
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

IFS= read -r -p 'Ad soyad: ' sepetim_admin_name
IFS= read -r -p 'E-posta: ' sepetim_admin_email
IFS= read -r -s -p 'Parola (15–128 karakter): ' sepetim_admin_password
printf '\n'
IFS= read -r -s -p 'Parola tekrar: ' sepetim_admin_confirmation
printf '\n'

if [[ "$sepetim_admin_password" != "$sepetim_admin_confirmation" ]]; then
  printf 'Parolalar eşleşmiyor.\n' >&2
  exit 1
fi

printf '%s\0%s\0%s\0' "$sepetim_admin_name" "$sepetim_admin_email" "$sepetim_admin_password" |
  node dist/cli/create-admin.js
