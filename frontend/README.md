
## Требования

| Программа | Версия | Ссылка |
|---|---|---|
| **Node.js** | 20.x или 22.x (LTS) | https://nodejs.org |
| **npm** | идёт с Node.js | — |
| **Git** | любая свежая | https://git-scm.com |

# 1. Клонировать репозиторий
git clone <URL-репозитория>  
cd frontend 

# 2. Установить зависимости фронта
cd frontend  
npm install

# 3. Установить зависимости бэка
cd ..  
cd backend  
npm install  
cd ..  
cd backend  
copy .env.example .env      # Windows  

или  

cp .env.example .env        # Linux/macOS

# Далее открыть два терминала:|
1  
cd backend  
npm start  
2  
cd frontend  
npm run dev

# Открыть http://localhost:5173 в браузере

У тестовых учеток одноименные логины а пороль везде password |

|Логин|Роль|Что проверяет
|-|-|-|
|author|Автор|Успешный вход, кабинет автора
|secretary|Секретарь КВЭК|Интерфейс секретаря
|expert|Эксперт|Интерфейс эксперта
|admin|Администратор|Админ-панель
|blocked|Автор (заблокирован)|Ошибка 403 USER_BLOCKED
|norole|Без роли|Ошибка 403 NO_ROLE