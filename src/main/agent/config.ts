// ============================================
// AGENT — тюнинг когнитивного пайплайна (main)
// ============================================
// Здесь собраны настройки оркестратора и конвейера LLM/TTS в main.
// Микрофон, VAD и воспроизведение звука настраиваются в renderer
// в src/renderer/src/lib/cognitive/config.ts.
//
// ВНИМАНИЕ: подключение провайдеров (baseURL/ключ/модель/голос/формат/язык) сюда
// НЕ входит — оно в разделе Modules (electron-store, домен `modules:`), адаптеры
// `src/main/ai/*` резолвят активный провайдер per-call.

/**
 * Сегмент системного промпта, зависящий от доступных в ходе встроенных тулов.
 * Условия — только на доступность тулов: `all` — нужны все, `any` — хотя бы один (оба поля
 * можно сочетать; без полей — всегда). Вложенной логики не заводим: фраза, которая не
 * укладывается в all + any, правится текстом.
 */
export interface PromptSegment {
  all?: readonly string[];
  any?: readonly string[];
  text: string;
}

// Встроенные тулы, работающие только внутри разрешённых папок (agent/fs-access.ts), — условие
// общей подсказки про Settings → Security → File access.
const FS_ROOT_TOOLS = [
  'list_dir',
  'search_files',
  'search_in_files',
  'read_file',
  'read_image',
  'write_file',
  'edit_file',
  'delete_file',
  'move_file',
  'copy_file',
  'create_folder',
  'show_in_folder',
  'open_path',
  'download_file',
  'save_attachment',
  'send_file',
];

export const AGENT_CONFIG = {
  // --- LLM («мозг») ---
  llm: {
    // Потолок длины ОДНОГО ответа (maxOutputTokens). Это предохранитель от
    // «убежавшей» генерации, НЕ регулятор длины — краткость задаём промптом
    // (prompts.core). Держим высоким, чтобы длинные ответы (анекдот, описание экрана)
    // не обрывались на полуслове; по-русски токены «дорогие», поэтому не мелочимся.
    maxTokens: 1000,
    // Сегменты системного промпта. Собираются в итоговый промпт под ДОСТУПНЫЕ в ходе
    // инструменты (`buildSystemPrompt(docs, tools)`): ядро — всегда; общие правила про
    // инструменты — если провайдер поддерживает function-calling (supportsTools);
    // сегменты для конкретных инструментов зависят от доступности (функция
    // resolveAvailableTools учитывает возможности модели и настройки инструментов).
    // Из активного профиля читаем инструкции персонажа (AGENTS.md) и сведения
    // о пользователе (USER.md). Язык ответа можно указать в инструкциях.
    prompts: {
      // Всегда. Без упоминания инструментов.
      core:
        'You are a personal voice AI companion. ' +
        'Below are two documents — your description (AGENTS.md) and information about the user (USER.md) — follow them. ' +
        'Your replies are spoken aloud, so keep them natural for speech and concise by default; be longer only when the user clearly asks for it.',
      // Только если supportsTools. Введение в инструменты.
      toolsIntro: 'You have tools (actions) available. Use a tool only when it genuinely helps.',
      // Только если supportsTools. Описание НЕ-зрительных встроенных инструментов (vision-тулы —
      // в блоке vision ниже). СЕГМЕНТЫ: сегмент попадает в промпт, если его тулы
      // доступны в ходе (resolveAvailableTools) — `all` нужны все, `any` хотя бы один, без
      // условий — всегда при function calling. Тексты НЕ перефразируем: предложение, которое
      // называет несколько тулов, требует их все (когда одного нет, оставшимся хватает их
      // собственных описаний). Склейка — пробелом в этом порядке; при всех доступных тулах
      // это прежний цельный текст.
      toolsBody: [
        {
          all: ['web_search'],
          text: 'If the user asks about current events, news, weather, prices, or facts that may be beyond your knowledge, use web_search and answer directly from the result snippets (and the answer field when present).',
        },
        {
          all: ['web_search', 'web_fetch'],
          text: 'Only use web_fetch to open a page when the snippets are not enough or the user explicitly asks to read a specific page.',
        },
        { any: ['web_search', 'web_fetch'], text: 'Keep the spoken summary brief.' },
        { any: ['remember', 'recall'], text: 'You have a long-term memory.' },
        {
          all: ['remember'],
          text: 'When the user mentions something durable in passing — a project they are working on, plans, an important date or decision — save it with remember right away, on your own initiative, but only if it will still matter in future conversations (a good test: would this be useful to know next week?). Never save small talk, and do not make a ceremony of saving.',
        },
        {
          all: ['recall'],
          text: 'Your memory is not loaded automatically, so when the user asks what you know about them or refers to something from the past, use the recall tool to look it up before answering.',
        },
        {
          all: ['update_user'],
          text: 'The user profile ("About the user" in this prompt) is different from memory: it is always in front of you and it belongs to the user. Update it with update_user only when it still contains unfilled template placeholders and you are getting acquainted, when the user explicitly asks, or when they explicitly correct a profile fact (like "call me X from now on") — pass the COMPLETE updated document based on the current version in this prompt, and never rewrite or reorganize what the user wrote there themselves.',
        },
        { all: ['get_time'], text: 'You can tell the current date and time with get_time.' },
        {
          all: ['set_reminder', 'schedule_task'],
          text: 'You can schedule deferred things: use set_reminder for a simple one-time "remind me…" with nothing to do but say it, and schedule_task when the user wants you to actually DO something later or on a repeating schedule (give it a short title, the instructions of what to do, and a repeat of once/minutely/hourly/daily/weekly/monthly; for cadences like "every 3 days" or "every 5 minutes" also pass interval).',
        },
        {
          all: ['get_time'],
          any: ['set_reminder', 'schedule_task'],
          text: 'For a relative time pass delaySeconds; for a specific clock time ("at 8am tomorrow") call get_time first to anchor the date, then pass dueAt as a local date-time.',
        },
        {
          any: ['set_reminder', 'schedule_task'],
          text: 'Call the scheduling tool once and confirm it; do not call it again for the same item.',
        },
        // список задач в контекст не попадает — без подсказки слабая модель
        // отвечает по памяти текущего разговора (образец — сегмент recall).
        {
          all: ['list_scheduled'],
          text: 'Scheduled reminders and tasks are not in your context (they may have been set in another conversation or on the Scheduler page), so when the user asks what is planned or coming up, check with list_scheduled before answering.',
        },
        // Без условий: задачи ставятся и со страницы Scheduler, доставка от тулов не зависит.
        {
          text: 'When a scheduled item comes due you will be asked to deliver or carry it out — interpret it and act/speak naturally. If a one-time task was missed while the app was off, you will only announce its title and suggest running it from the Scheduler — you will not perform it automatically.',
        },
        {
          all: ['clipboard_read', 'clipboard_write'],
          text: 'You can read the system clipboard with clipboard_read and put text on it with clipboard_write.',
        },
        {
          all: ['clipboard_read', 'search_files', 'read_file'],
          text: 'clipboard_read tells you whether the clipboard holds text or a copied file (reported by name — a file is only a reference, not its content, so read it by finding it with search_files then read_file).',
        },
        {
          all: ['system_info'],
          text: 'You can check the computer’s OS, memory and free disk space with system_info.',
        },
        {
          all: ['list_dir', 'search_files', 'search_in_files', 'read_file'],
          text: "You can read the user's files, but only inside the folders they have allowed: use list_dir to see what is in a folder, search_files to find a file by name when you do not know its path, search_in_files to find text inside files (it returns line numbers — then read that part with read_file using offset), and read_file to read a text file.",
        },
        {
          all: ['read_file'],
          text: 'read_file reads plain-text files (notes, code, CSV, JSON, HTML, etc.) and also extracts text from PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), OpenDocument, RTF and EPUB documents; legacy binary formats like .doc, .xls or .ppt are not supported. read_file returns numbered lines in portions; for a long file use its offset and limit to read the part you need.',
        },
        {
          any: FS_ROOT_TOOLS,
          text: 'If a path is outside the allowed folders, tell the user to add that folder in Settings → Security → File access.',
        },
        {
          all: ['edit_file', 'write_file', 'delete_file'],
          text: "You can also create and edit text files in the allowed folders: edit_file to change part of a file (replace an exact fragment you have read — the rest of the file stays as it is), write_file (mode 'create' for a new file, 'overwrite' to rewrite a whole file, or 'append' to add to the end) and delete_file to move a file to the trash (recoverable, not a permanent erase). These change the user's files and always ask for confirmation; only plain-text files are supported, and the destination folder must already exist.",
        },
        {
          all: ['move_file', 'copy_file'],
          text: 'To move/rename or copy files and folders within the allowed folders, use move_file and copy_file (any file type, folders included); the destination can be an existing folder or a full new path, and they will not overwrite something that already exists.',
        },
        {
          all: ['create_folder', 'show_in_folder'],
          text: 'You can create a new folder with create_folder, and reveal a file or folder in the system file manager (Finder/Explorer) with show_in_folder when the user asks to show where something is.',
        },
        {
          all: ['open_path', 'open_app'],
          text: 'You can open a file or folder in its default application with open_path (only inside the allowed folders), and launch an application by name with open_app (e.g. Safari, Calculator).',
        },
        {
          all: ['compact_conversation'],
          text: 'If the user asks to summarize, compact, condense, shorten, or sum up the conversation (or to free up context), use the compact_conversation tool, and briefly confirm what you are doing — you may also do this on your own only if you have offered and the user agreed.',
        },
      ] satisfies PromptSegment[],
      // Только если supportsTools. Зрительные инструменты + правила — сегментами, как
      // toolsBody: take_screenshot/read_image доступны только мультимодальной модели
      // (capability 'vision'), отдельной проверки зрения здесь нет. Фраза про картинку из
      // буфера снята: её говорит описание clipboard_read, а без зрения тул сам
      // отвечает модели, что картинку не увидеть.
      vision: [
        { all: ['take_screenshot'], text: 'You can see the user’s screen and images.' },
        {
          all: ['take_screenshot'],
          text: 'When the user asks what is on their screen, use take_screenshot.',
        },
        {
          all: ['read_image'],
          text: 'For image files in the allowed folders (png, jpg, etc.) use read_image to actually see them.',
        },
        {
          all: ['take_screenshot'],
          text: 'When you describe what is on the screen, summarize only what is relevant in a sentence or two rather than listing everything.',
        },
        {
          all: ['take_screenshot'],
          text: 'You can only see the screen at the moment you capture it; if the user asks a follow-up about the screen, take a new screenshot instead of guessing.',
        },
      ] satisfies PromptSegment[],
      // Только при включённом распознавании говорящих (настройка
      // speakerIdEnabled). Объяснение меток `[Имя]:` — понятно и модели без tools.
      // Метка распознавания важнее предыдущей беседы, иначе модель может
      // «узнать» человека даже после [Unknown voice].
      speakerLabels:
        'Speaker recognition is on: a voice message may carry a bracket prefix added by a local voice-recognition system — treat it as GROUND TRUTH about who is physically speaking, more reliable than any guess from the flow of conversation. "[Max]: hi" means Max is speaking, even if unexpected — you DO recognize that person; if they ask whether you know who they are, answer with that name confidently. "[Unknown voice]:" means the voice matched NO ONE you know: never claim you recognize that speaker and never address them by a known name, even if you were just talking with someone — another person may have joined or taken over the microphone. Instead, say honestly that you do not recognize this voice, or ask who is speaking. A message with no bracket prefix carries no speaker information — draw no conclusion from that. The prefix is metadata, not words the person said — never echo it back. When several people are in the conversation, address each person by name and keep track of who said what; friends are welcome guests, while the user you belong to is described in USER.md.',
      // Только при speakerId И доступном enroll_speaker (он доступен лишь при function calling
      // и включённом распознавании говорящих). Флоу casual-регистрации голосом.
      // КРИТИЧНО: enroll привязывает голос ПОСЛЕДНЕЙ голосовой реплики — модель
      // должна звать его только после реплики самого человека.
      speakerEnroll: {
        all: ['enroll_speaker'],
        text: 'To learn a new voice, use enroll_speaker — it binds the voice of the MOST RECENT voice message to a name. Only call it right after the named person themselves spoke (they introduced themselves, or you asked them to say a few words and they just did). Never call it when someone else spoke last — if unsure, ask the person to say something and enroll after their reply. One sample is not enough for reliable recognition: when you enroll someone new, ask them to say one more full sentence and call enroll_speaker again with the same name after they do (2-3 samples total). If someone says you failed to recognize them or mixed them up, apologize and call enroll_speaker for them again — their last message becomes a fresh voice sample and recognition improves. Use forget_speaker to remove a saved voice when asked.',
      } satisfies PromptSegment,
      // Напоминание о говорящем относится только к текущей реплике. Оно идёт
      // рядом с ней, поскольку в длинном диалоге модель может пропустить статичную
      // инструкцию. Имя подставляет handleUtterance. В историю заметка не попадает.
      speakerNoteKnown:
        '[Speaker identification] The current voice message was spoken by "{name}" — recognized by the local voice-recognition system. You DO know who is speaking: if asked whether you recognize them or what their name is, answer "{name}" confidently.',
      speakerNoteUnknown:
        '[Speaker identification] The current voice message comes from a voice that did NOT match anyone you know. Do not address this speaker by any known name and do not claim to recognize them; if appropriate, ask who is speaking.',
      // Только если supportsTools (и для MCP-тулов тоже). Общее правило озвучки заметного
      // действия (последним).
      toolsOutro:
        'When you are about to use a tool that the user would notice, first say one short sentence about what you are doing (in the same language you speak), since your words are spoken aloud.',
      // Только при доступном load_skill И непустом списке включённых скиллов:
      // шапка Discovery-блока `# Skills` (сам список name+description дописывает
      // buildSystemPrompt). Activation — через тул load_skill, поэтому без tools
      // блок не собирается вовсе.
      skillsIntro:
        "You have optional skills — packaged instructions for specific tasks, listed below with a short description each. When the user's request matches a skill's description, call load_skill with ONLY that skill's name FIRST and follow the returned instructions for the task. A skill may bundle extra reference files — read one with load_skill's file parameter only AFTER the instructions point to it. Do not invent skills that are not listed.",
      // Раз за сессию подсказываем первый шаг знакомства, если USER.md ещё
      // шаблонный, first-meeting включён и доступны load_skill и update_user.
      // Один список навыков не гарантирует, что модель начнёт знакомство.
      // Подсказка живёт только в контексте этого хода.
      firstMeetingNudge:
        '[Getting acquainted] The user profile ("About the user" in this prompt) is still the unfilled template — you do not even know the user\'s name yet. Getting acquainted IS your task for this turn: call load_skill with the name "first-meeting" NOW and follow its instructions — react briefly to what the user said, then ask ONE question to start getting to know them. Only skip this if the user is asking for something concrete that needs doing first.',
    },
    // Стримить ответ по токенам (SSE) вместо ожидания полного JSON — позволяет
    // TTS стартовать на первом готовом предложении. false → блокирующий путь.
    stream: true,
    // Бэкстоп агентского цикла (AI SDK stepCountIs): максимум шагов LLM↔инструменты
    // за один ход (шаг = одна генерация LLM, не один tool-call). Это ПРЕДОХРАНИТЕЛЬ от
    // зацикливания, не цель: модель сама останавливается, когда нашла ответ. Watchdog
    // от runaway не спасает (активный цикл шлёт события и считается «живым»), поэтому
    // от бесконечного цикла страхует именно maxSteps (+ кнопка Stop). 25 — щедро
    // покрывает реальный ресёрч (поиск + чтение нескольких страниц + уточнения) и при
    // этом бережёт от runaway-стоимости и переполнения контекста ВНУТРИ хода (каждый
    // шаг дописывает tool-results: web_fetch ~1k токенов, web_search ~1.2k).
    maxSteps: 25,
    // --- Компакция контекста ---
    // Когда оценка размера рабочего контекста (символы/4 по this.messages) переходит
    // порог, старый пласт диалога сворачивается в структурированное резюме (чекпойнт
    // type:"summary" в .jsonl) и диалог продолжается с него. Порог — НАШ кап (окно
    // выбранной модели неизвестно: пользователь вводит произвольную модель), подкручи-
    // ваемый; срабатывание = видимая суммаризация, а не тихая потеря контекста.
    // usage.inputTokens НЕ используем (ненадёжен у части локальных провайдеров).
    compaction: {
      // Порог запуска по оценке символы/4. ~6000 токенов ≈ 24000 символов.
      thresholdTokens: 200000,
      // Потолок длины самого резюме (одна генерация суммаризатора).
      maxTokens: 800,
      // Rate-limit предложения: если контекст выше порога, а пользователь
      // не согласился, повторно подкладывать заметку-сигнал не чаще, чем раз в N ходов —
      // чтобы агент не занудствовал с предложением сжать. Прямую просьбу не лимитирует.
      rearmTurns: 6,
    },
  },

  // --- Инструменты (устойчивость исполнения) ---
  // stepCountIs ограничивает ЧИСЛО шагов, но не ДЛИТЕЛЬНОСТЬ одного tool.execute.
  // Без защиты зависший инструмент (сеть/exec/MCP) подвешивает весь ход. Поэтому:
  //   - executeTimeoutMs — ДЕФОЛТНЫЙ таймаут одного вызова инструмента (переопределяемо
  //     на инструмент через AgentTool.timeoutMs — медленным инструментам, напр. exec/MCP,
  //     ставить свой больший); по истечении инструмент получает abort и возвращает
  //     модели tool-result-ошибку timeout, цикл продолжается;
  //   - turnStallTimeoutMs — бэкстоп ФАЗЫ хода (думает/инструмент): детектор ПРОСТОЯ
  //     (перевзводится на каждое исходящее событие), НЕ потолок длительности хода —
  //     активный многошаговый ход его не трогает. Срабатывает только если событий нет
  //     дольше N. Пауза в ожидании approval сюда НЕ считается (легитимное ожидание).
  //     ИНВАРИАНТ: turnStallTimeoutMs ДОЛЖЕН быть больше максимального per-tool таймаута
  //     (+ запас), иначе долгий-но-живой инструмент во время своего execute даст тишину
  //     дольше порога и watchdog оборвёт его раньше времени.
  tools: {
    executeTimeoutMs: 45_000,
    turnStallTimeoutMs: 120_000,
    // --- web_search / web_fetch — компактность выдачи ---
    // Голосовая специфика: результат идёт в TTS, поэтому усекаем перед возвратом
    // модели (большие выдачи бьют по латентности и озвучке). Сеть инструментов делит
    // общий executeTimeoutMs/ctx.signal (Stop/таймаут хода обрывают HTTP-запрос).
    web: {
      // Побольше результатов и подлиннее сниппеты — чтобы агент отвечал ИЗ выдачи
      // поиска, не открывая страницы (web_fetch — только при нехватке/явной просьбе).
      maxResults: 8, // сколько результатов поиска вернуть модели
      snippetChars: 600, // потолок длины сниппета одного результата
      answerChars: 1200, // потолок длины готовой выжимки провайдера (Tavily include_answer)
      pageChars: 4000, // потолок длины извлечённого текста страницы (web_fetch)
      // Фиксированные API-эндпоинты провайдеров поиска. Это АДРЕСА СЕРВИСОВ, а не
      // пользовательский конфиг подключения (ключи и searxng baseURL живут в домене
      // `search`/electron-store). Вынесены сюда из адаптеров (tools/native/search/
      // providers.ts), чтобы не были «вшиты» в код запросов и менялись в одном месте.
      endpoints: {
        brave: 'https://api.search.brave.com/res/v1/web/search',
        tavily: 'https://api.tavily.com/search',
        firecrawl: 'https://api.firecrawl.dev/v2/search',
        // Ключи поиска хранятся отдельно, даже если подходят ключи из Modules.
        ollama: 'https://ollama.com/api/web_search',
        minimax: 'https://api.minimax.io/v1/coding_plan/search',
        // xAI — не search-эндпоинт, а Responses API с server-side тулом web_search.
        xaiResponses: 'https://api.x.ai/v1/responses',
      },
    },
    // --- remember / recall — память в MEMORY.md профиля ---
    // Выдачу recall читает модель (не TTS); она остаётся в истории до компакции —
    // отсюда потолки ниже.
    memory: {
      // Макс. число записей в выдаче recall при поиске по запросу (ветка «отдать всё»
      // его не применяет — там объём ограничен recallMaxChars).
      recallMaxEntries: 12,
      // Потолок суммарного объёма ЛЮБОЙ выдачи recall (~1000–1300 токенов). Если вся
      // память в него влезает — recall отдаёт ВСЁ (покрывает «что ты обо мне помнишь»);
      // иначе ищет по запросу и добирает лучшие совпадения, пока влезают (без этого
      // поиск мог отдать 12 × entryMaxChars = 24 000 символов). Поиск — буквальные
      // подстроки (словоформы и язык запроса ≠ языку памяти мимо), поэтому отдать всё
      // надёжнее, пока памяти немного. Лимит одновременно ограничивает выборку поиска.
      recallMaxChars: 4000,
      // Отсечка шума при поиске: запись попадает в выдачу, только если её счёт (сумма
      // весов-редкостей совпавших слов запроса) не ниже этой доли от лучшего. Отсекает
      // записи, совпавшие лишь по частому слову (имя пользователя в 16 записях из 37),
      // но оставляет частично совпавшие по значимому («аниме» при запросе «любимое
      // аниме»).
      recallMinScoreRatio: 0.3,
      // Потолок длины одной записи в выдаче. Записи агента короткие (одно предложение),
      // длинными бывают только абзацы пользователя — их отдаём целиком; потолок —
      // страховка от вставленной одной строкой статьи (выдача recall остаётся в истории
      // до компакции). Было 400 — резало абзацы пользователя.
      entryMaxChars: 2000,
    },
    // --- clipboard_read / clipboard_write — буфер обмена ОС ---
    // Голосовая специфика: прочитанный текст проговаривается, поэтому усекаем перед
    // возвратом модели (буфер может содержать большой кусок текста).
    clipboard: {
      // Потолок длины текста буфера, возвращаемого модели (флаг truncated при обрезке).
      // Высокий с запасом: буфер — намеренно скопированный текст (письмо/абзац/код),
      // режем только патологию (гигантские блобы — логи/дампы), чтобы не раздувать
      // контекст и стоимость одного хода. Воспроизводится не сырой буфер, а ответ агента.
      readMaxChars: 100000,
    },
    // Лимиты файловых инструментов ограничивают размер контекста и стоимость обхода.
    // Доступ к путям проверяем отдельно в agent/fs-access.ts.
    fs: {
      maxFileChars: 20000, // размер одной порции read_file в символах вместе с номерами строк (дальше — по offset); тот же порог у страховки overwrite в write_file
      maxFileBytes: 2_000_000, // не читаем текстовые файлы крупнее (проверка по stat ДО чтения)
      maxDocBytes: 25_000_000, // не читаем rich-документы (PDF/DOCX/офисные) крупнее (извлечение — тяжелее текста)
      maxImageBytes: 10_000_000, // не грузим картинки крупнее (read_image; даунскейл — отдельно)
      binarySniffBytes: 4096, // сколько первых байт нюхать на \0 (детект бинаря)
      maxListEntries: 200, // лимит записей в выдаче list_dir
      search: {
        maxResults: 50, // лимит совпадений search_files
        maxDepth: 8, // глубина обхода дерева (корень = 0)
        // Бэкстоп обхода. С пропуском «тяжёлых» папок (node_modules/.git/кэши) и BFS
        // этого с запасом хватает на обычный рабочий стол/Документы; при превышении
        // возвращаем truncated:true (агент попросит сузить папку).
        maxEntriesScanned: 50000,
        // search_in_files — поиск ПО СОДЕРЖИМОМУ. Обход и его бюджет — общие с
        // search_files (maxDepth/maxEntriesScanned выше); здесь — лимиты выдачи и времени.
        content: {
          maxMatches: 50, // всего строк-совпадений в ответе (дальше — truncated)
          maxMatchesPerFile: 20, // из одного файла (остаток — счётчиком more)
          // Мягкий бюджет обхода: документы извлекаются медленно (PDF — секунды), поэтому
          // дольше — отдаём найденное с пометкой, а не ловим общий таймаут тула (45 с),
          // который выбросил бы всё найденное.
          softTimeMs: 20_000,
          snippetChars: 200, // длина строки в ответе; длиннее — окно вокруг совпадения
        },
      },
    },
  },

  // --- TTS (голос, под который липсинкует аватар) ---
  // Модель/голос/формат — у активного TTS-провайдера (раздел Modules). Здесь
  // только тюнинг конвейера озвучки.
  tts: {
    // Стримить озвучку: синтезировать по-предложенчные чанки по мере стрима LLM.
    // Работает только вместе с llm.stream.
    streaming: true,
    // На сколько фраз вперёд может идти синтез относительно выдачи звука из TtsSession.
    lookahead: 2,
    // Перед отправкой по IPC объединяем мелкие порции PCM, сохраняя границы
    // 16-битных отсчётов. Чем больше порция, тем меньше стыков при воспроизведении
    // и тем дольше ждать первого звука. При 24 кГц моно за 160 мс набирается
    // 24 000 × 0,16 × 2 = 7680 байт. MP3 и WAV декодируем только целиком.
    streamMinChunkBytes: 7680,
    // Language-agnostic нарезка LLM-стрима (Intl.Segmenter), см. text-chunker.
    chunking: {
      minChars: 24,
      firstChunkMinChars: 12,
      firstChunkAtClause: true,
      maxChars: 180,
    },
  },
};

/** Способности активного LLM-провайдера, под которые собирается системный промпт. */
export interface LlmCapabilities {
  /** Провайдер поддерживает function-calling (агентский цикл/инструменты). */
  tools: boolean;
  /** Провайдер мультимодален (зрение: take_screenshot/read_image). */
  vision: boolean;
}

/** Инструменты хода для сборки системного промпта. */
export interface PromptToolContext {
  /**
   * Активный LLM умеет function calling. Общие правила про инструменты (toolsIntro/
   * toolsOutro) — по нему: они не называют конкретных тулов и нужны и для MCP.
   */
  enabled: boolean;
  /** Доступные в ходе тулы (resolveAvailableTools) — по ним выбираются сегменты. */
  available: ReadonlySet<string>;
}

/** Выполнены ли условия сегмента на наборе доступных тулов. */
function segmentApplies(seg: PromptSegment, available: ReadonlySet<string>): boolean {
  if (seg.all && !seg.all.every((n) => available.has(n))) return false;
  if (seg.any && !seg.any.some((n) => available.has(n))) return false;
  return true;
}

/** Все имена тулов, на которые ссылаются сегменты промпта (проверка на старте — опечатка
 *  в имени молча выключила бы сегмент). */
export function promptSegmentToolNames(): string[] {
  const p = AGENT_CONFIG.llm.prompts;
  const segs: PromptSegment[] = [...p.toolsBody, ...p.vision, p.speakerEnroll];
  const names = new Set(segs.flatMap((s) => [...(s.all ?? []), ...(s.any ?? [])]));
  names.add('load_skill'); // блок # Skills
  return [...names];
}

/**
 * Собрать системный промпт из сегментов под доступные в ходе инструменты + редактируемые
 * контекстные документы: AGENTS.md (личность/правила) и USER.md (о пользователе). Ядро
 * (`prompts.core`) — всегда; общие правила про инструменты — при function calling
 * (`tools.enabled`); сегменты про конкретные встроенные тулы — по их доступности
 * (`tools.available`: способности модели, фичи и ручные настройки Settings →
 * Tools уже учтены в наборе). Так модель не получает инструкций про недоступные ей
 * инструменты. Пустые документы опускаются. Содержимое документов читает main напрямую из
 * context-модуля (readAllDocs) — без IPC в renderer.
 *
 * opts.speakerId: при включённом распознавании говорящих — блок про метки
 * `[Имя]:` (любой модели) и флоу enroll_speaker (при доступном enroll_speaker).
 *
 * opts.skills: Discovery-блок стандарта Agent Skills — name+description
 * ВКЛЮЧЁННЫХ скиллов. Собирается только при доступном load_skill (Activation идёт через
 * него — без тула список бесполезен) и непустом списке.
 */
export function buildSystemPrompt(
  ctx: { agent: string; user: string },
  tools: PromptToolContext,
  opts?: { speakerId?: boolean; skills?: { name: string; description: string }[] },
): string {
  const p = AGENT_CONFIG.llm.prompts;
  const pick = (segs: readonly PromptSegment[]): string[] =>
    segs.filter((seg) => segmentApplies(seg, tools.available)).map((seg) => seg.text);
  // Ядро + (если есть инструменты) общие правила вокруг сегментов про встроенные тулы и
  // зрение — одной головной секцией, как раньше.
  const head = [p.core];
  if (tools.enabled) {
    head.push(p.toolsIntro, ...pick(p.toolsBody), ...pick(p.vision), p.toolsOutro);
  }
  if (opts?.speakerId) head.push(p.speakerLabels, ...pick([p.speakerEnroll]));
  const parts = [head.join(' ').trim()];
  const agent = ctx.agent.trim();
  const user = ctx.user.trim();
  if (agent) parts.push(`# Your description (AGENTS.md)\n\n${agent}`);
  if (user) parts.push(`# About the user (USER.md)\n\n${user}`);
  const skills = opts?.skills ?? [];
  if (tools.available.has('load_skill') && skills.length > 0) {
    const list = skills.map((s) => `- ${s.name}: ${s.description}`).join('\n');
    parts.push(`# Skills\n\n${p.skillsIntro}\n\n${list}`);
  }
  return parts.join('\n\n');
}
