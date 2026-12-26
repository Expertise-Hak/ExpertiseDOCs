# Тестовые пользователи staging

Запуск вручную администратором на dev.myfavteam.ru после успешного деплоя
версии с модулем `app.staging_accounts`. Публичной ручки и автоматического
создания при миграции нет. Не запускайте на production. Используйте вымышленные
материалы и контакты. Пароли дают реальные полномочия на staging, в том числе
административные. Не передавайте общий файл участникам тестирования.

Выполните от root. Команды проверяют домен контейнера Nginx и SHA запущенного
API. При повторном запуске используется тот же закрытый файл.

```bash
bash <<'STAGING'
set -euo pipefail
umask 077
cd /etc/expertisedocs/staging
exec 9>.deploy/lock
flock -n 9
read -r project < compose-project
read -r sha previous < .deploy/releases
[[ $sha =~ ^[0-9a-f]{40}$ ]]
api=$project-api-1
domain=$(docker exec "$project-nginx-1" printenv DOMAIN)
[[ $domain == dev.myfavteam.ru ]]
[[ $(docker inspect -f '{{.Config.Image}}' "$api") == "ghcr.io/expertise-hak/expertisedocs-api:$sha" ]]
accounts() {
  docker exec -i -e TEST_ACCOUNT_DOMAIN="$domain" "$api" python -m app.staging_accounts "$1"
}
file=/root/expertisedocs-staging-accounts.json
if [[ ! -e $file ]]; then
  tmp=$(mktemp /root/.expertisedocs-accounts.XXXXXXXX)
  trap 'unlink "$tmp"' EXIT
  accounts generate </dev/null > "$tmp"
  test -s "$tmp"
  ln "$tmp" "$file"
fi
[[ ! -L $file && -f $file && $(stat -c '%u:%a' "$file") == 0:600 ]]
accounts create < "$file"
STAGING
```

В защищённой сессии root откройте `/root/expertisedocs-staging-accounts.json`.
Передавайте каждому участнику только его реквизиты через менеджер паролей.
Не вставляйте файл в чат или логи. Не удаляйте файл до блокировки группы.

| Ключ | Сценарий |
| --- | --- |
| author | Подаёт материал и скачивает утверждённое ЭЗ |
| other | Проверяет недоступность чужой заявки |
| secretary | Принимает заявку, выбирает маршрут, комиссию и регистрирует ЭЗ |
| admin | Проверяет выдачу и отзыв полномочия председателя |
| chair | Эксперт с полномочием председателя |
| expert1, expert2 | Эксперты основной комиссии |
| reserve | Доступный эксперт вне выбранной комиссии |

В профилях экспертов указаны «Математическая робототехника» и «Искусственный
интеллект». Если направления нет, команда добавит его. Отключённые направления
не активирует. Секретарь выбирает chair, expert1 и expert2, назначает chair
председателем. Входите в разных профилях браузера. Каждый эксперт даёт мнение,
секретарь регистрирует согласованное ЭЗ, все трое подтверждают выбранную версию.
Затем chair утверждает ЭЗ отдельно. У reserve не должно быть доступа.

После теста повторите блок выше, заменив последнюю команду
`accounts create < "$file"` на `accounts disable < "$file"`.
Все восемь аккаунтов будут заблокированы, их сессии и полномочия председателя
отозваны. Заявки и документы сохраняются. Повторный запуск create не сбрасывает
пароли и не снимает блокировку.
