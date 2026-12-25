# Совместимость React и FastAPI

Срез исходников от a0f1d19 с локальными правками frontend. Источники — [Swagger UI](https://dev.myfavteam.ru/docs#/) и [OpenAPI 3.1](https://dev.myfavteam.ru/openapi.json) Auth Service 1.0.0, backend/app/main.py, schemes.py, tables.py, auth.py, dependencies/permissions.py, frontend/src/api. Все 33 пары метод + путь совпали. Внешние запросы ограничены документацией. Нет VERIFIED для прикладных операций, тесты с подменой ответов не подтверждают запись в PostgreSQL.

CONTRACT_MATCH означает совпадение используемой части контракта по коду. PARTIAL — доступна часть сценария. BACKEND_BLOCKED — без сервера нельзя закончить подключение. DOC_MISMATCH — явное противоречие. MOCK_ONLY — целевой процесс только в демо. UNVERIFIED — недостаточно подтверждений. FIX_REQUIRED — исправление клиента ещё требуется. Статус транспорта и выполнение всей истории оцениваются отдельно.

## HTTP-операции

Секретарь = IECC_secretary. Председатель не выделен в отдельную роль. Параметры пути целочисленные. Указаны основные ошибки схемы и кода, дополнительно возможны сетевые и серверные сбои. У словарей без response_model поля взяты из return. Последний столбец — строка main.py. Для заблокированных команд дан ближайший метод интерфейса, HTTP-вызов не выполняется.

| № | Сценарий | Frontend | HTTP | URL | Path | Query | Request DTO | Ответ | Авторизация | Роль / право | Ошибки | Статус | Адаптация или зависимость | Строка |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Регистрация нового пользователя | register | POST | /register | — | — | UserRegister | 201 UserOut | — | публично | 409, 422, 500 | CONTRACT_MATCH | 201 → вход, при сбое входа почта сохраняется | 40 |
| 2 | Авторизация пользователя | login | POST | /login | — | — | UserLogin | 200 TokenResponse | — | публично | 401, 403, 422 | CONTRACT_MATCH | JWT через общий клиент, D1 | 69 |
| 3 | Обновление Access-токена | refresh | POST | /refresh | — | — | RefreshRequest | 200 TokenResponse | refresh_token | refresh | 401, 403, 422 | CONTRACT_MATCH | Один запрос для параллельных 401, D1 | 94 |
| 4 | Профиль текущего пользователя | fetchMe | GET | /me | — | — | — | 200 UserOut | Bearer | JWT | 401, 403 | CONTRACT_MATCH | Проверка роли и профиля после входа и перезагрузки | 124 |
| 5 | Изменение роли пользователя (для администраторов) | admin.execute(access) | PATCH | /admin/users/{user_id}/role | user_id | — | RoleUpdate | 200 UserOut | Bearer | admin | 400, 401, 403, 404, 409, 422 | DOC_MISMATCH | B1, D1. Нет исходной учётной записи для безопасного изменения | 129 |
| 6 | Блокировка пользователя (для администраторов) | admin.execute(access) | PATCH | /admin/users/{user_id}/status | user_id | — | UserStatusUpdate | 200 UserOut | Bearer | admin | 400, 401, 403, 404, 422 | BACKEND_BLOCKED | B1. UserOut без статуса, D1 | 154 |
| 7 | Список активных направлений | listFields | GET | /fields | — | — | — | 200 {id,name,code}[] | Bearer | author | 401, 403 | CONTRACT_MATCH | Активные направления по имени. Нужен заполненный справочник | 472 |
| 8 | Создать черновик заявки | createForm | POST | /forms | — | — | FormDraftCreate | 201 FormResponse | Bearer | author | 401, 403, 422 | PARTIAL | Только поля схемы, B2 | 478 |
| 9 | Мои заявки | listMyForms | GET | /forms | — | status, search, type, date_from, date_to, skip, limit | — | 200 FormResponse[] | Bearer | author | 401, 403, 422 | CONTRACT_MATCH | Страницы по 100 с дедупликацией, фильтры после загрузки | 497 |
| 10 | Получить свою заявку | getForm | GET | /forms/{form_id} | form_id | — | — | 200 FormResponse | Bearer | автор-владелец | 401, 403, 404, 422 | CONTRACT_MATCH | Отдельное получение версий справок | 525 |
| 11 | История заявки и комментарии | getForm.history | GET | /forms/{form_id}/history | form_id | — | — | 200 FormEventOut[] по форме данных | Bearer | автор-владелец | 401, 403, 404, 422 | CONTRACT_MATCH | Данные в карточке, отдельный GET не нужен | 533 |
| 12 | Изменить черновик или возвращенную заявку | updateForm, detachFile | PATCH | /forms/{form_id} | form_id | — | FormDraftUpdate | 200 FormResponse | Bearer | автор-владелец | 401, 403, 404, 409, 422 | PARTIAL | Редактирование и отвязка через file_ids, B2 | 551 |
| 13 | Отправить заявку секретарю | submitForm | POST | /forms/{form_id}/submit | form_id | — | FormSubmit | 200 FormResponse | Bearer | автор-владелец | 401, 403, 404, 409, 422 | PARTIAL | Адаптация типа после отправки, B2 | 570 |
| 14 | Загрузить и проверить файл заявки | uploadFile | POST | /files | — | type | multipart file | 201 {id,name,type,size,checksum} | Bearer | author | 400, 401, 403, 413, 415, 422 | CONTRACT_MATCH | Проверки файла, multipart и отдельная привязка. B3 | 639 |
| 15 | Приложить тезисы после согласования | attachTheses | POST | /forms/{form_id}/files/{file_id} | form_id, file_id | — | — | 200 FormResponse | Bearer | автор-владелец | 401, 403, 404, 409, 422 | CONTRACT_MATCH | Только approved и upload_theses | 662 |
| 16 | Скачать файл заявки или авторскую справку | downloadFile, download, preview | GET | /files/{file_id} | file_id | — | — | 200 FileResponse | Bearer | загрузивший, секретарь, admin или активный эксперт с привязкой | 401, 403, 404, 422 | CONTRACT_MATCH | Двоичный ответ, D2 и B4 | 680 |
| 17 | Причины возврата заявок | getReturns | GET | /forms/{form_id}/returns | form_id | — | — | 200 {reason,reason_id,created_at}[] | Bearer | автор-владелец | 401, 403, 404, 422 | CONTRACT_MATCH | Причины автора | 700 |
| 18 | Сформировать авторскую справку PDF и DOCX | generateCertificate | POST | /forms/{form_id}/certificate | form_id | — | AuthorCertificateCreate | 201 AuthorCertificateResponse | Bearer | автор-владелец | 401, 403, 404, 409, 422 | CONTRACT_MATCH | Перечитать заявку и версии после создания | 707 |
| 19 | Список версий авторской справки | getForm → withCertificates | GET | /forms/{form_id}/certificate | form_id | — | — | 200 AuthorCertificateResponse[] | Bearer | автор-владелец | 401, 403, 404, 422 | CONTRACT_MATCH | Сортировка версий и проверка актуальности | 770 |
| 20 | Зафиксировать подписание авторской справки | signCertificate | POST | /forms/{form_id}/certificate/{certificate_id}/sign | form_id, certificate_id | — | CertificateSignRequest | 200 AuthorCertificateResponse | Bearer | автор-владелец | 401, 403, 404, 409, 422 | CONTRACT_MATCH | Фиксация подписания, без КЭП | 777 |
| 21 | Загрузить скан подписанной авторской справки | uploadFile | POST | /forms/{form_id}/certificate/{certificate_id}/scan | form_id, certificate_id | — | multipart file | 200 AuthorCertificateResponse | Bearer | автор-владелец | 401, 403, 404, 409, 413, 415, 422 | CONTRACT_MATCH | Скан только после подписи | 811 |
| 22 | Зафиксировать ручную сверку оригинала, названия и подписей | execute(check) | POST | /secretary/forms/{form_id}/certificate/{certificate_id}/check | form_id, certificate_id | — | CertificateCheckRequest | 200 AuthorCertificateResponse | Bearer | секретарь | 401, 403, 404, 409, 422 | BACKEND_BLOCKED | B5. Нет certificate_id у секретаря | 853 |
| 23 | Реестр заявок секретаря | secretary.list | GET | /secretary/forms | — | status, critical_only, search | — | 200 FormResponse[] | Bearer | секретарь | 401, 403, 422 | PARTIAL | Локальный поиск и фильтрация полного ответа. B4 | 881 |
| 24 | Карточка заявки секретаря | secretary.get | GET | /secretary/forms/{form_id} | form_id | — | — | 200 FormResponse | Bearer | секретарь | 401, 403, 404, 422 | PARTIAL | Отдельно читаются возвраты. B4, B5 | 906 |
| 25 | Принять заявку в работу | execute(accept) | POST | /secretary/forms/{form_id}/accept | form_id | — | — | 200 FormResponse | Bearer | секретарь | 401, 403, 404, 409, 422 | BACKEND_BLOCKED | B5. Нельзя принять без проверки | 914 |
| 26 | Вернуть заявку автору с причиной | execute(return) | POST | /secretary/forms/{form_id}/return | form_id | — | ReturnRequest | 200 FormResponse | Bearer | секретарь | 401, 403, 404, 409, 422 | CONTRACT_MATCH | Причина 3–4000, статусы submitted, values_check, accepted | 929 |
| 27 | Назначить экспертов | execute(team) | POST | /secretary/forms/{form_id}/assign | form_id | — | AssignExperts | 200 {form_id,assigned_expert_ids} | Bearer | секретарь | 401, 403, 404, 409, 422 | BACKEND_BLOCKED | B6. Нет списка экспертов и параметров комиссии | 955 |
| 28 | Назначенные мне заявки | expert.list | GET | /expert/assignments | — | — | — | 200 {assignment_id,form_id,assigned_at,status,review_status}[] | Bearer | expert | 401, 403 | CONTRACT_MATCH | Активные назначения, получение каждой карточки отдельно | 978 |
| 29 | Карточка назначенной заявки и материалы | expert.get | GET | /expert/assignments/{assignment_id} | assignment_id | — | — | 200 {assignment_id,form} | Bearer | expert, своё активное | 401, 403, 404, 422 | PARTIAL | Проверка assignment_id, B7 | 986 |
| 30 | Сохранить или отправить экспертное мнение | saveReview | PUT | /expert/assignments/{assignment_id}/review | assignment_id | — | ReviewSave | 200 {id,assignment_id,option_ids,reason,status} | Bearer | expert, своё активное | 401, 403, 404, 409, 422 | PARTIAL | Черновик и отправка без подписи, B7 | 992 |
| 31 | Доступные пункты экспертного чек-листа | reviewOptions | GET | /expert/review-options | — | — | — | 200 {id,code,label,description}[] | Bearer | expert | 401, 403 | CONTRACT_MATCH | Только реальные активные варианты. Пустой ответ блокирует ввод | 1027 |
| 32 | Сформировать итоговое заключение | createConclusionDraft | POST | /secretary/forms/{form_id}/conclusion | form_id | — | ConclusionCreate | 200 {id,form_id,version,content,status} | Bearer | секретарь | 401, 403, 404, 422 | PARTIAL | Отдельный черновик, не регистрация ЭЗ. B8 | 1032 |
| 33 | История возвратов заявки | secretary.get → returns | GET | /secretary/forms/{form_id}/returns | form_id | — | — | 200 {id,reason,reason_id,created_at,secretary_id}[] | Bearer | секретарь | 401, 403, 404, 422 | CONTRACT_MATCH | История возвратов карточки | 1043 |

## Расхождения

- D1. В OpenAPI для login, refresh и обоих административных PATCH присутствуют 200 с моделью и дополнительное описание 201. В коде обычный успех 200. Неизвестная роль в PATCH role документирована как 409, обработчик возвращает 400. Команде следует согласовать коды и примеры ошибок.
- D2. GET файла описан как application/json с пустой схемой, обработчик возвращает FileResponse. Клиент читает Blob. Отразить бинарный ответ в OpenAPI. У ряда ответов в реестре схема пустая, нужны явные response_model. В частности, проверить назначения, варианты, мнения и черновик заключения.
- Отсутствие операции в обоих источниках не считается противоречием. Права и бизнес-проверки ниже сверены с локальными историями и кодом. Доступность развёрнутого обработчика по документации не устанавливается.

## Вопросы команде backend

| № | Приоритет | Роль и сценарий | Фактический контракт и причина | Ожидаемое изменение и влияние |
| --- | --- | --- | --- | --- |
| B1 | P0 | Администратор, учётные записи и аудит | 5–6. Swagger содержит только изменение одного атрибута. Нет чтения списка, фильтров, статуса в UserOut, защиты последнего администратора, API справочников и общего аудита | Добавить защищённую выдачу пользователей с ID, ФИО, email, ролью и статусом, поиском и пагинацией. Проверять ограничения изменений на сервере и возвращать результат. Отдельно согласовать справочники и журнал. До этого нельзя найти нового автора или безопасно выбирать цель PATCH |
| B2 | P1 | Автор, черновик и повторная экспертиза | 8, 10, 12, 13. Схемы без контакта, признаков обучения, перевода в черновике, ревизии и истории версий подачи | Согласовать сохранение анкеты, снимки, контроль конкурентного изменения и связь с исходной заявкой. Иначе после открытия понадобится повторный ввод |
| B3 | P1 | Автор, вложения | 12, 14–15. Загрузка, привязка и повторное чтение независимы, нет DELETE | Определить очистку непривязанных файлов и повтор операций. PATCH исключает ссылку, не удаляет файл физически |
| B4 | P0 | Секретарь и администратор, доступ | 16, 23–24, 33. Обработчик файлов допускает admin. Исключения для draft и rejected применяются к пересчёту срочности, не к финальной выдаче. Детальная выборка не ограничивает статус. GET реестра делает commit | Проверять видимость и материалы на сервере, согласовать безопасное чтение. Убрать побочные эффекты GET. Клиентские фильтры недостаточны |
| B5 | P0 | Секретарь, проверка и приём | 22, 24–25. Для check нужен certificate_id, GET версий ограничен автором. Скан хранится в справке. FormResponse не даёт её ID. Три флага сверки не покрывают полный чек-лист. Приём проверяет только submitted | Предоставить секретарю версию, скан и данные комплекта. Читать и сохранять проверку, валидировать актуальность при приёме, уточнить роль бумажных оригиналов. До этого последовательность check → accept недостоверна |
| B6 | P0 | Секретарь, комиссия | 27. Нет кандидатов, маршрута, председателя, смены состава и проверки исходного статуса в assign | Предоставить список доступных экспертов и серверную проверку конфликтов, состава, перехода и замены с отзывом доступа. Ручной ввод неизвестных ID небезопасен |
| B7 | P1 | Эксперт, мнение | 28–31. Карточка содержит form, нет содержимого review. Отправка завершает назначение, последнее активное переводит заявку в awaiting_approvement. Нет подтверждения подписания или согласия | Вернуть сохранённый выбор, текст, версию и данные подписи. Предоставить секретарю чтение мнений и проверить заполнение активных критериев. Повторное открытие пока не восстанавливает черновик |
| B8 | P0 | Секретарь, эксперт, председатель и автор, итог | 32. Создаётся только draft. Нет чтения, регистрации, подписей, данных кворума, утверждения и выдачи | Добавить проверку полномочий председателя по комиссии, получение мнений, регистрацию и подписи версии, идемпотентное утверждение с аудитом, доступ автора, архив и экспорт. Полный цикл заблокирован |
| B9 | P1 | Автор и секретарь, внешняя экспертиза | В OpenAPI нет операций СЗ и результатов внешнего этапа | Согласовать состояния, отправку, версию результата и возврат комиссии. Не подменять внутренними статусами |
| B10 | P1 | Все роли, вход | 1–4. Локальная учётная запись с JWT. Нет SSO и серверного завершения сессии | Согласовать провайдера и отзыв сессии, если нужны. Сейчас выход удаляет только локальные токены |

## Сверка историй

В объединённой ветке нет BACKLOG.md. Использованы оригинальные заголовки локальной копии Экспертиза-Сириус/docs/BACKLOG.md в соседнем проекте. Это сверка охвата, без заявления о закрытии критериев. 49 уникальных ID, включая 33 M. Цифры после стрелки — строки реестра HTTP. Прочерк означает отсутствие целевой операции.

| ID | Приоритет | История | Метод и операции | Статус | Ограничение или результат |
| --- | --- | --- | --- | --- | --- |
| AUT-01 | M | Вход через SSO | login, fetchMe → 2 4 | PARTIAL | B10. Парольный вход, без SSO |
| AUT-02 | M | Подача заявки | createForm, updateForm, uploadFile, submitForm → 8 12 14 13 | PARTIAL | B2, B3. Подача есть, часть анкеты не сохраняется |
| AUT-03 | M | Авторская справка | generateCertificate, signCertificate, uploadFile, downloadFile → 18 19 20 21 16 | CONTRACT_MATCH | Генерация, подпись, скан и чтение. Время генерации не измерено |
| AUT-04 | M | Кабинет и статусы | listMyForms, getForm, getReturns → 9 10 17 | CONTRACT_MATCH | Статусы, возвраты и все страницы |
| AUT-05 | M | Доработка и повторная подача | updateForm, submitForm, getReturns → 12 13 17 | PARTIAL | B2. Исправление и повторная отправка без снимков версий |
| AUT-06 | S | Отзыв заявки | withdrawForm | MOCK_ONLY | Нет операции отзыва |
| AUT-07 | M | Получение заключения | getForm, downloadFile → - | MOCK_ONLY | B8. Нет выдачи файла ЭЗ |
| AUT-08 | S | Передача бумажных документов | — | UNVERIFIED | Бумажная передача не подтверждается API |
| AUT-09 | M | Служебная записка для внешней экспертизы | updateMemo → - | MOCK_ONLY | B9. Нет серверного учёта СЗ |
| AUT-10 | M | Повторная экспертиза изменённого материала | createForm → - | MOCK_ONLY | B2. Нет связи с исходной версией |
| SEC-01 | M | Реестр заявок | list, get → 23 24 | PARTIAL | B4. Скрытие черновиков на клиенте не защищает API |
| SEC-02 | S | Поиск и фильтрация | list → 23 | PARTIAL | Поиск и фильтрация загруженного реестра |
| SEC-03 | M | Проверка комплектности и оформления | get, download, execute(check) → 24 16 22 | BACKEND_BLOCKED | B5. Доступны только переданные в files материалы |
| SEC-04 | M | Приём заявки | execute(accept) → 25 | BACKEND_BLOCKED | B5. Проверку обойти нельзя |
| SEC-05 | M | Возврат с причиной | execute(return), get → 26 33 | CONTRACT_MATCH | Причина и история возвратов, включая accepted |
| SEC-06 | M | Направление и маршрут | execute(route) → - | MOCK_ONLY | B6. Серверный маршрут не определён |
| SEC-07 | M | Назначение комиссии | execute(team) → 27 | BACKEND_BLOCKED | B6. Контракт принимает только expert_ids |
| SEC-08 | M | Изменение состава | execute(team) → - | MOCK_ONLY | B6. Нет смены комиссии и пересчёта |
| SEC-09 | S | Контроль сроков и напоминания | Deadline | PARTIAL | Сроки видны, отправка напоминаний не подтверждена |
| SEC-10 | M | Формирование и регистрация ЭЗ | createConclusionDraft / execute(register) → 32 | PARTIAL | B8. Только создание черновика |
| SEC-11 | M | Реестр и архив | list, exportRegistry, execute(archive) → - | MOCK_ONLY | B8. Нет реестра, архива и экспорта |
| SEC-12 | S | Учёт бумажных оригиналов | execute(check) | MOCK_ONLY | Оригиналы отдельно отмечаются в демо |
| SEC-13 | M | Инициирование внешней экспертизы | execute(external) → - | MOCK_ONLY | B9. Нет начала внешней ветки |
| SEC-14 | M | Согласование СЗ и внешняя отправка | execute(memo, send) → - | MOCK_ONLY | B9. Нет фиксации согласования и отправки |
| SEC-15 | M | Результат внешней экспертизы | execute(result) → - | MOCK_ONLY | B9. Нет приёма результата |
| SEC-16 | M | Выдача утверждённого ЭЗ | execute(issue) → - | MOCK_ONLY | B8. Нет учёта выдачи |
| EXP-01 | M | Назначенные заявки | list, get → 28 29 | CONTRACT_MATCH | Список активных, карточка по ID назначения |
| EXP-02 | M | Просмотр материалов | get, preview → 29 16 | PARTIAL | B4, B7. Только файлы из карточки |
| EXP-03 | M | Выбор А–Ж | reviewOptions, saveReview → 31 30 | PARTIAL | B7. Варианты сервера, полнота А–Ж не подтверждена |
| EXP-04 | M | Мотивированное мнение | saveReview → 30 | PARTIAL | B7. Черновик записывается, чтения нет |
| EXP-05 | M | Подписание экспертного мнения | saveReview / execute(sign) → 30 | PARTIAL | B7. Отправка без цифровой подписи |
| EXP-06 | M | Подписание итогового ЭЗ членами комиссии | execute(final) → - | MOCK_ONLY | B8. Нет подписания ЭЗ |
| CHR-01 | M | Проверка кворума и согласия | get → - | MOCK_ONLY | B8. Нет серверных полномочий и решения о кворуме |
| CHR-02 | M | Утверждение итогового ЭЗ | approve → - | MOCK_ONLY | B8. Нет утверждения версии |
| ADM-01 | M | Пользователи и роли | get, execute(create, access) → 5 6 | BACKEND_BLOCKED | B1. Нет выдачи списка и профиля выбранного пользователя |
| ADM-02 | M | Реестр экспертов | get, execute(profile) → - | MOCK_ONLY | B1, B6. Нет управления экспертами |
| ADM-03 | M | Справочники и маршруты | get, execute(entry, route) → - | MOCK_ONLY | B1. Нет операций ведения справочников |
| ADM-04 | M | Журнал аудита | get, exportAudit → - | MOCK_ONLY | B1. Нет общего журнала и выгрузки |
| OPT-01 | C | Копирование черновика | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| OPT-02 | C | Сравнение версий | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| OPT-03 | C | Расширенная аналитика нагрузки | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| OPT-04 | C | Предпросмотр шаблона | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-01 | W | Боевой SSO | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-02 | W | Квалифицированная ЭП | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-03 | W | Интеграция с Тессой/СЭД | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-04 | W | ИИ-подсветка фрагментов | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-05 | W | Расширенный маршрут подписания | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-06 | W | Согласование с научным руководителем | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |
| FUT-07 | W | Автоматическая доставка уведомлений | — | UNVERIFIED | Вне текущего объёма, отдельной операции в OpenAPI нет |

## Повторная проверка

Запуск из корня описан в README. Для тестов frontend/tests в отдельных чистых профилях Vite использовать testRegistration из registration.browser.js, testContracts из contracts.browser.js и testRolesReal из roles-real.browser.js при VITE_USE_MOCK=false. Все три подменяют HTTP локально. При true отдельно запускать testAdmin, testChairUI(true) и testLayout. Проверять на синтетических материалах. Для сквозного теста с БД нужен отдельный разрешённый стенд.
