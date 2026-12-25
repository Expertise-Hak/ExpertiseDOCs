# Автоматическое развёртывание staging по SSH

После успешного `publish` GitHub Actions передаёт полный SHA на VPS. Для push в `dev` используется GitHub Environment `staging` и пользователь `expertise-deploy`. Отдельный ключ GitHub Actions разрешает только `deploy <полный SHA>`. На сервере системная служба запускает установленную администратором версию скрипта. Проверка HEAD ветки dev выполняется после получения серверной блокировки и повторяется непосредственно перед заменой контейнеров.

Перед выпуском с серверными сессиями проверьте [доверенную конфигурацию и план восстановления миграции 04](staging-migration-04.md).

## 1. Подготовить доверенную копию на VPS

Выполняйте команды в существующей административной сессии root. Сохраните её открытой до проверки SSH. Нужны Ubuntu 24.04, systemd, OpenSSH, sudo, Git и уже работающие Docker и Docker Compose. Доставьте проверенный срез файлов отдельно административным способом. В примере он находится в `/root/ExpertiseDOCs`. Команды установки выполняйте при отсутствии активного развёртывания.

Узнайте **точное** имя действующего Compose-проекта из `docker compose ls`. Проверьте принадлежность контейнеров, например `docker ps --filter label=com.docker.compose.project=ИМЯ_ПРОЕКТА`. Затем выполните команды ниже, подставив значение `project`.

```bash
src=/root/ExpertiseDOCs
trusted=/etc/expertisedocs/staging
project='ПОДСТАВЬТЕ_ИМЯ_COMPOSE_ПРОЕКТА'

install -d -o root -g root -m 0700 /etc/expertisedocs "$trusted" "$trusted/scripts"
install -d -o root -g root -m 0755 /usr/local/libexec
install -o root -g root -m 0755 "$src/ops/staging/ssh-gate" /usr/local/libexec/expertisedocs-ssh-gate
install -o root -g root -m 0750 "$src/ops/staging/dev-tip" /usr/local/libexec/expertisedocs-dev-tip
install -o root -g root -m 0750 "$src/ops/staging/staging-deploy" /usr/local/sbin/expertisedocs-staging-deploy
install -o root -g root -m 0700 "$src/scripts/deploy.sh" "$trusted/scripts/deploy.sh"
install -o root -g root -m 0600 "$src/docker-compose.yaml" "$src/docker-compose.deploy.yaml" "$src/.env" "$trusted/"
install -D -o root -g root -m 0755 "$src/frontend/nginx/19-upload-limit.envsh" "$trusted/frontend/nginx/19-upload-limit.envsh"
cp -R "$src/nginx" "$trusted/"
chown -R root:root "$trusted/nginx"
chmod -R go-w "$trusted/nginx"
printf '%s\n' "$project" > "$trusted/compose-project"
chmod 0600 "$trusted/compose-project"

# Сохранить существующие данные, сертификаты, журналы и состояние релизов.
for directory in .deploy certbot logs; do
  test -d "$src/$directory" || exit 1
  ln -s "$src/$directory" "$trusted/$directory"
done
```

Команды символьных ссылок предназначены для первичной установки. Все исполняемые файлы, Compose, шаблоны Nginx, `.env` и родительские каталоги должны контролироваться root. Каталоги с действующими данными не должны быть доступны на запись пользователю `expertise-deploy`. Сохраните действующую конфигурацию GHCR у root в `/root/.docker`.

Переключите внешний Nginx на доверенные конфигурацию и шаблоны. Команда пересоздаёт только Nginx. Перед запуском проверьте, что `NGINX_CONF` в установленном `.env` соответствует HTTPS-конфигурации и сертификат доступен. Возможен краткий перерыв HTTPS.

```bash
cd "$trusted"
export COMPOSE_PROJECT_NAME="$project"
read -r RELEASE_SHA previous < .deploy/releases
export RELEASE_SHA
docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web config --quiet
docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web ps
docker compose -f docker-compose.yaml -f docker-compose.deploy.yaml --profile web \
  up -d --force-recreate --no-deps --no-build --pull never nginx
curl -fsS https://dev.myfavteam.ru/ -o /dev/null
curl -fsS https://dev.myfavteam.ru/openapi.json -o /dev/null
```

После перехода администратор обслуживает проект из доверенного каталога с тем же `COMPOSE_PROJECT_NAME`. Обновляйте копии скриптов, Compose, настроек Nginx и `.env` после отдельного просмотра и проверки изменений. GitHub Actions не копирует эти файлы и не обновляет рабочую копию на VPS. Разрешение на push в dev и публикацию образов остаётся частью доверенной границы приложения. Контейнер API по-прежнему имеет штатный доступ к БД и uploads.

Для файлового API S3 обновите Compose, шаблоны Nginx и скрипт `19-upload-limit.envsh` в доверенном каталоге. В `.env` задайте настройки S3 и предел `MAX_UPLOAD_SIZE_MIB`. После изменения предела пересоздайте API, frontend и внешний Nginx. При обычном reload Nginx не применяет новые значения из окружения.

## 2. Проверить HEAD публичной ветки dev по HTTPS

VPS анонимно запрашивает `refs/heads/dev` командой `git ls-remote` по адресу `https://github.com/Expertise-Hak/ExpertiseDOCs.git`. Для этого нужны исходящий доступ к `github.com` по TCP 443 и актуальный пакет `ca-certificates`. Токены и ключи для чтения репозитория не требуются. Авторизация в GHCR остаётся отдельной.

Если staging уже настроен, достаточно установить проверенный файл `dev-tip` из нового среза командой ниже в отсутствие активного развёртывания. При первичной настройке он уже установлен на шаге 1.

```bash
install -o root -g root -m 0750 /root/ExpertiseDOCs/ops/staging/dev-tip /usr/local/libexec/expertisedocs-dev-tip
```

Скопируйте полный SHA последнего коммита [ветки dev](https://github.com/Expertise-Hak/ExpertiseDOCs/commits/dev/) и проверьте его на VPS.

```bash
/usr/local/libexec/expertisedocs-dev-tip 'ПОДСТАВЬТЕ_ТЕКУЩИЙ_SHA_DEV' && echo 'SHA совпадает'
```

Скрипт проверяет TLS-сертификат GitHub и запрещает перенаправления. Если SHA не совпадает, ветка недоступна, проверка TLS не пройдена или запрос не завершился за 25 секунд, развёртывание останавливается. Если репозиторий станет закрытым, анонимная проверка также завершится ошибкой.

## 3. Настроить ограниченный вход с GitHub Actions

Создайте входной ключ Ed25519 **на административной машине**, например `ssh-keygen -t ed25519 -N '' -f staging-actions -C expertisedocs-actions-staging`. На VPS нужен только файл `staging-actions.pub`.

```bash
install -d -o root -g root -m 0755 /var/empty/expertise-deploy /etc/ssh/authorized_keys
useradd --no-create-home --home-dir /var/empty/expertise-deploy --shell /bin/dash expertise-deploy
# Путь к публичному ключу должен указывать на файл, переданный администратором.
pubkey=/root/staging-actions.pub
{ printf 'restrict,command="/usr/local/libexec/expertisedocs-ssh-gate" '; cat "$pubkey"; } \
  > /etc/ssh/authorized_keys/expertise-deploy
chown root:root /etc/ssh/authorized_keys/expertise-deploy
chmod 0644 /etc/ssh/authorized_keys/expertise-deploy
id expertise-deploy

visudo -cf "$src/ops/staging/sudoers"
install -o root -g root -m 0440 "$src/ops/staging/sudoers" /etc/sudoers.d/expertisedocs-staging
visudo -c
sudo -l -U expertise-deploy
install -o root -g root -m 0644 "$src/ops/staging/sshd.conf" /etc/ssh/expertisedocs-staging.conf
```

В конец `/etc/ssh/sshd_config` добавьте строку `Include /etc/ssh/expertisedocs-staging.conf` один раз. Размещение в конце оставляет блок `Match User` вне области глобальных настроек. У пользователя должна остаться только собственная группа и единственное право sudo из файла выше. Административный пароль ему не задаётся. Блок пользователя отключает альтернативную авторизацию через SSH CA и AuthorizedKeysCommand. Для данного пользователя используйте обычный список `AcceptEnv` для локали и отключённый `PermitUserEnvironment`.

```bash
sshd -t
sshd -T -C user=expertise-deploy,host=staging-client,addr=127.0.0.1 | \
  grep -E 'forcecommand|disableforwarding|permittty|permituserrc|permituserenvironment|authorizedkeysfile|authenticationmethods'
systemctl reload ssh
```

Сверьте ограничения для `expertise-deploy` и убедитесь, что обычная административная SSH-сессия по-прежнему открывается. Команды `id`, запрос PTY и SFTP через deploy-ключ должны завершаться отказом. [Документация OpenSSH для Ubuntu](https://manpages.ubuntu.com/manpages/noble/man5/sshd_config.5.html).

## 4. Настроить GitHub Environment

В Settings → Environments создайте `staging`. В Deployment branches and tags выберите правило **только для ветки dev**. Создайте Environment secrets.

| Secret | Значение |
|---|---|
| `STAGING_SSH_HOST` | DNS-имя или IPv4 VPS, доступного по TCP 22, без схемы и порта |
| `STAGING_SSH_PRIVATE_KEY` | Весь приватный ключ `staging-actions`, включая заголовок и последнюю строку |
| `STAGING_SSH_KNOWN_HOSTS` | Строка known_hosts для точного значения `STAGING_SSH_HOST` с проверенным публичным host key VPS |

Получите публичный ключ сервера из доверенной административной сессии или панели провайдера. Например, на VPS прочитайте `/etc/ssh/ssh_host_ed25519_key.pub` и сверьте отпечаток командой `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. В known_hosts сохраните строку `имя_хоста ssh-ed25519 публичная_часть`. Закрепите ключ до запуска CI. При ротации сверяйте новый отпечаток перед обновлением секрета. При доступном механизме согласований Environment можно дополнительно ограничить доступ к секретам проверкой. [Документация GitHub Actions о средах и конкуренции](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments).

## 5. Первый автоматический запуск и журнал

После разрешённого push в dev проверьте `integration → publish → deploy`. Job ждёт завершения системной службы и выводит имя unit. Отсоединение SSH не останавливает запущенную службу. Серверный lock сериализует вызовы, а GitHub Actions не отменяет выполняющийся job при постановке следующего. Устаревший SHA, включая повторный запуск старого CI, будет отклонён. Если dev обновится уже после начала замены контейнеров, запуск завершится, а следующий job снова проверит актуальную ветку.

```bash
journalctl -u "expertisedocs-staging-$RELEASE_SHA.service" --no-pager
cat /etc/expertisedocs/staging/.deploy/releases
```

Сохраняются предыдущий успешный релиз, резервные копии, проверки HTTPS и ограничения на откат миграций. Откат проводит администратор из доверенного каталога, с прежним именем Compose-проекта. Сначала остановите выдачу новых staging job и дождитесь завершения активного unit. Используйте `bash scripts/deploy.sh --rollback` без автоматического режима проверки HEAD. Deploy-ключ не принимает команду отката. Подробнее о резервных копиях и ручном восстановлении см. [README](../README.md#развёртывание-staging-из-ghcr).
