import OBR from "@owlbear-rodeo/sdk";

const EXT_ID = "com.ardperia.asmodean-temptation";
const CONFIG_KEY = `${EXT_ID}/config`;
const RECORD_PREFIX = `${EXT_ID}/player/`;
const MAX_EVENTS = 12;

const THRESHOLDS = {
  2: { max: 4, required: 3 },
  3: { max: 6, required: 4 },
  4: { max: 8, required: 5 },
  5: { max: 10, required: 6 },
  6: { max: 12, required: 7 },
  7: { max: 14, required: 8 },
  8: { max: 16, required: 9 }
};

const SINS = ["Гнев", "Убийство", "Жадность", "Зависть", "Предательство", "Угнетение", "Вред", "Гордыня"];
const CATEGORIES = ["Могущество", "Знание", "Лишения", "Ролевые цели"];

const state = {
  ready: false,
  demo: false,
  role: "PLAYER",
  myId: "demo-player",
  myName: "Игрок",
  activeTab: "mine",
  roomMeta: {},
  party: [],
  toast: null,
  demoRecord: null,
  demoConfig: { patron: "none" }
};

const app = document.querySelector("#app");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function keyForPlayer(id) {
  return `${RECORD_PREFIX}${encodeURIComponent(id)}`;
}

function defaultRecord(playerName = "Игрок") {
  return {
    version: 1,
    playerName,
    characterName: "",
    evil: false,
    seekingCursedSoul: false,
    temptations: 0,
    accepted: 0,
    manualCorruption: 0,
    events: [],
    updatedAt: Date.now()
  };
}

function normalizeRecord(record, playerName = "Игрок") {
  const base = defaultRecord(playerName);
  if (!record || typeof record !== "object") return base;
  return {
    ...base,
    ...record,
    playerName: String(record.playerName || playerName || "Игрок"),
    characterName: String(record.characterName || ""),
    evil: Boolean(record.evil),
    seekingCursedSoul: Boolean(record.seekingCursedSoul),
    temptations: Math.max(0, Math.floor(Number(record.temptations) || 0)),
    accepted: Math.max(0, Math.floor(Number(record.accepted) || 0)),
    manualCorruption: Math.floor(Number(record.manualCorruption) || 0),
    events: Array.isArray(record.events) ? record.events.slice(0, MAX_EVENTS) : []
  };
}

function getConfig() {
  if (state.demo) return state.demoConfig;
  const value = state.roomMeta?.[CONFIG_KEY];
  return value && typeof value === "object" ? { patron: "none", ...value } : { patron: "none" };
}

function getMyRecord() {
  if (state.demo) return normalizeRecord(state.demoRecord, state.myName);
  return normalizeRecord(state.roomMeta?.[keyForPlayer(state.myId)], state.myName);
}

function initialBonus(record) {
  return (record.evil ? 1 : 0)
    + (record.seekingCursedSoul ? 1 : 0)
    + (getConfig().patron === "death-pursuers" ? 1 : 0);
}

function corruption(record) {
  return Math.max(0, initialBonus(record) + record.accepted * 2 + record.manualCorruption);
}

function thresholdFor(record) {
  return THRESHOLDS[record.temptations] || null;
}

function formatDate(timestamp) {
  if (!timestamp) return "";
  try {
    return new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" }).format(new Date(timestamp));
  } catch {
    return "";
  }
}

function notify(message, error = false) {
  state.toast = { message, error };
  render();
  if (!state.demo && OBR.isAvailable) {
    try { OBR.notification.show(message); } catch { /* The in-extension toast remains available. */ }
  }
  window.clearTimeout(notify.timeout);
  notify.timeout = window.setTimeout(() => {
    state.toast = null;
    render();
  }, 2600);
}

async function mutateRecord(playerId, updater) {
  if (state.demo) {
    state.demoRecord = normalizeRecord(updater(normalizeRecord(state.demoRecord, state.myName)), state.myName);
    state.demoRecord.updatedAt = Date.now();
    render();
    return;
  }
  const key = keyForPlayer(playerId);
  const latest = await OBR.room.getMetadata();
  const current = normalizeRecord(latest?.[key], playerId === state.myId ? state.myName : "Игрок");
  const next = normalizeRecord(updater(current), current.playerName);
  next.updatedAt = Date.now();
  await OBR.room.setMetadata({ [key]: next });
  state.roomMeta = { ...(state.roomMeta || {}), [key]: next };
  render();
}

async function saveConfig(patch) {
  if (state.demo) {
    state.demoConfig = { ...state.demoConfig, ...patch };
    render();
    return;
  }
  if (state.role !== "GM") return;
  const latest = await OBR.room.getMetadata();
  const current = latest?.[CONFIG_KEY] && typeof latest[CONFIG_KEY] === "object"
    ? latest[CONFIG_KEY] : { patron: "none" };
  const next = { ...current, ...patch };
  await OBR.room.setMetadata({ [CONFIG_KEY]: next });
  state.roomMeta = { ...(state.roomMeta || {}), [CONFIG_KEY]: next };
  render();
}

function recordsFromMetadata(metadata) {
  const records = [];
  for (const [key, value] of Object.entries(metadata || {})) {
    if (!key.startsWith(RECORD_PREFIX) || !value || typeof value !== "object") continue;
    const encodedId = key.slice(RECORD_PREFIX.length);
    let id = encodedId;
    try { id = decodeURIComponent(encodedId); } catch { /* Keep the encoded id. */ }
    records.push({ id, record: normalizeRecord(value, "Игрок") });
  }
  return records;
}

function thresholdMarkup(record) {
  const threshold = thresholdFor(record);
  if (!threshold) {
    const message = record.temptations < 2
      ? "В книге нет порога для менее чем двух искушений."
      : "В таблице книги указаны значения только для 2–8 искушений.";
    return `<div class="threshold"><span class="threshold-dot"></span><div><strong>Порог порчи пока не рассчитывается</strong>${message}</div></div>`;
  }
  const reached = corruption(record) >= threshold.required;
  return `<div class="threshold ${reached ? "reached" : ""}">
    <span class="threshold-dot"></span>
    <div><strong>${reached ? "Порог порчи достигнут" : "До порога порчи"}</strong>
      ${corruption(record)} из ${threshold.required} очков для порчи при ${record.temptations} искушениях. Окончательная проверка — при достижении Нессуса.
    </div>
  </div>`;
}

function statsMarkup(record) {
  const threshold = thresholdFor(record);
  const score = corruption(record);
  const reached = threshold && score >= threshold.required;
  return `<div class="stats">
    <div class="stat"><div class="stat-label">Искушения</div><strong class="stat-value">${record.temptations}</strong></div>
    <div class="stat"><div class="stat-label">Очки порчи</div><strong class="stat-value ${reached ? "danger" : ""}">${score}</strong></div>
    <div class="stat"><div class="stat-label">Поддался</div><strong class="stat-value">${record.accepted}</strong></div>
  </div>${thresholdMarkup(record)}`;
}

function eventMarkup(event) {
  const title = event.title || event.sin || "Искушение";
  const meta = [event.sin, event.category, formatDate(event.at)].filter(Boolean).join(" · ");
  let outcome = "Отказался (+0)";
  let className = "";
  if (event.accepted) {
    outcome = "Поддался (+2)";
    className = "accepted";
  } else if (event.kind === "adjustment") {
    outcome = "Коррекция";
  }
  return `<div class="event">
    <div class="event-main"><div class="event-title">${escapeHtml(title)}</div><div class="event-meta">${escapeHtml(meta || event.note || "")}</div></div>
    <div class="event-result ${className}">${outcome}</div>
  </div>`;
}

function historyMarkup(events, limit = 8) {
  if (!events?.length) return `<div class="empty">Пока нет записей. Первое предложение Асмодея появится здесь.</div>`;
  return `<div class="event-list">${events.slice(0, limit).map(eventMarkup).join("")}</div>`;
}

function mineView() {
  const record = getMyRecord();
  const config = getConfig();
  return `
    <section class="panel">
      <div class="panel-head">
        <div><p class="kicker">Личный счётчик</p><h2 class="panel-title">Мои искушения</h2><p class="panel-note">Каждое предложение отмечается отдельно. Порча растёт только тогда, когда персонаж поддаётся.</p></div>
      </div>
      ${statsMarkup(record)}
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2 class="panel-title">Профиль персонажа</h2><p class="panel-note">Начальные очки порчи учитываются автоматически.</p></div></div>
      <form id="profileForm">
        <div class="form-grid">
          <div class="field full"><label for="characterName">Имя персонажа</label><input id="characterName" name="characterName" maxlength="60" placeholder="Например, Эйданаир Виндир" value="${escapeHtml(record.characterName)}" /></div>
        </div>
        <div class="checks">
          <label class="check-row"><input type="checkbox" name="evil" ${record.evil ? "checked" : ""} /><span>У персонажа злое мировоззрение <small>+1 очко начальной порчи</small></span></label>
          <label class="check-row"><input type="checkbox" name="seekingCursedSoul" ${record.seekingCursedSoul ? "checked" : ""} /><span>Персонаж разыскивает собственную проклятую душу <small>+1 очко начальной порчи</small></span></label>
          <div class="check-row"><span aria-hidden="true">◆</span><span>Покровитель группы: ${config.patron === "death-pursuers" ? "Преследователи смерти" : "другой / не выбран"} <small>${config.patron === "death-pursuers" ? "+1 очко порчи каждому персонажу" : "Групповой бонус не применяется"}</small></span></div>
        </div>
        <div class="actions"><button class="btn" type="submit">Сохранить профиль</button></div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-head"><div><p class="kicker">Новая запись</p><h2 class="panel-title">Предложение искушения</h2><p class="panel-note">Отметь каждое искушение, даже если отказался от сделки.</p></div></div>
      <form id="temptationForm">
        <div class="form-grid">
          <div class="field full"><label for="temptationTitle">Что предложили?</label><input id="temptationTitle" name="title" maxlength="60" placeholder="Краткое название или описание" /></div>
          <div class="field"><label for="sin">Грех</label><select id="sin" name="sin">${SINS.map(sin => `<option>${sin}</option>`).join("")}</select></div>
          <div class="field"><label for="category">Категория</label><select id="category" name="category">${CATEGORIES.map(category => `<option>${category}</option>`).join("")}</select></div>
        </div>
        <div class="checks">
          <label class="check-row"><input type="checkbox" name="accepted" /><span>Персонаж поддался искушению <small>При отметке добавится +2 очка порчи</small></span></label>
        </div>
        <div class="actions"><button class="btn primary" type="submit">Зафиксировать искушение</button></div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-head"><div><h2 class="panel-title">История искушений</h2><p class="panel-note">Последние записи этого персонажа.</p></div></div>
      ${historyMarkup(record.events, 10)}
    </section>`;
}

function gmCard(entry, onlineIds) {
  const { id, record } = entry;
  const active = onlineIds.has(id);
  const threshold = thresholdFor(record);
  const reached = threshold && corruption(record) >= threshold.required;
  const label = record.characterName || "Персонаж не указан";
  const player = record.playerName || "Игрок";
  const baseFlags = [
    record.evil ? "злое мировоззрение +1" : "",
    record.seekingCursedSoul ? "поиск проклятой души +1" : "",
    getConfig().patron === "death-pursuers" ? "Преследователи смерти +1" : ""
  ].filter(Boolean);
  const baseText = baseFlags.length ? `Начальная порча: ${baseFlags.join(" · ")}` : "Начальные бонусы не выбраны";
  return `<article class="player-card">
    <div class="player-top">
      <div><h3 class="player-name">${escapeHtml(label)}</h3><div class="player-sub">${escapeHtml(player)} · ${escapeHtml(baseText)}</div></div>
      <span class="online ${active ? "" : "offline"}">${active ? "в комнате" : "не в комнате"}</span>
    </div>
    <div class="player-stats">
      <div class="player-stat"><span>Искушений</span><strong>${record.temptations}</strong></div>
      <div class="player-stat"><span>Очки порчи</span><strong class="${reached ? "danger" : ""}">${corruption(record)}</strong></div>
      <div class="player-stat"><span>Поддался</span><strong>${record.accepted}</strong></div>
    </div>
    ${threshold ? `<div class="threshold ${reached ? "reached" : ""}"><span class="threshold-dot"></span><div><strong>${reached ? "Порог достигнут" : "Порог не достигнут"}</strong>${corruption(record)} / ${threshold.required} очков при ${record.temptations} искушениях (проверка в Нессусе).</div></div>` : `<div class="threshold"><span class="threshold-dot"></span><div><strong>Нет порога в таблице</strong>Книга содержит значения для 2–8 искушений.</div></div>`}
    <div class="correction"><span class="correction-label">Корректировка искушений</span><div class="correction-controls"><button class="btn subtle small" data-action="gm-temptations" data-player="${escapeHtml(id)}" data-delta="-1" aria-label="Уменьшить искушения">−</button><button class="btn subtle small" data-action="gm-temptations" data-player="${escapeHtml(id)}" data-delta="1">+1</button></div></div>
    <div class="correction"><span class="correction-label">Корректировка очков порчи</span><div class="correction-controls"><button class="btn subtle small" data-action="gm-corruption" data-player="${escapeHtml(id)}" data-delta="-1">−1</button><button class="btn subtle small" data-action="gm-corruption" data-player="${escapeHtml(id)}" data-delta="1">+1</button></div></div>
    <details class="card-details"><summary>История событий (${record.events.length})</summary>${historyMarkup(record.events, 8)}</details>
    <div class="actions"><button class="btn danger small" data-action="gm-reset" data-player="${escapeHtml(id)}">Сбросить счётчики</button></div>
  </article>`;
}

function gmView() {
  const records = recordsFromMetadata(state.roomMeta);
  const onlineIds = new Set([state.myId, ...(state.party || []).map(player => player.id)]);
  const config = getConfig();
  if (state.demo && state.demoRecord) records.push({ id: state.myId, record: state.demoRecord });
  records.sort((a, b) => {
    const byName = (a.record.characterName || a.record.playerName).localeCompare(b.record.characterName || b.record.playerName, "ru");
    return byName;
  });
  return `
    <section class="panel">
      <div class="panel-head"><div><p class="kicker">Панель мастера</p><h2 class="panel-title">Состояние группы</h2><p class="panel-note">Изменения игроков появляются здесь автоматически, без обновления страницы.</p></div></div>
      <div class="field"><label for="patron">Покровитель группы</label><select id="patron"><option value="none" ${config.patron !== "death-pursuers" ? "selected" : ""}>Другой / не выбран</option><option value="death-pursuers" ${config.patron === "death-pursuers" ? "selected" : ""}>Преследователи смерти (+1 всем)</option></select></div>
      <p class="panel-note">Бонус применяется ко всем персонажам автоматически. Изменять покровителя может только мастер.</p>
      <div class="divider"></div>
      <div class="gm-toolbar"><p class="section-label" style="margin:0">Персонажи · ${records.length}</p><button class="btn subtle small" data-action="refresh">Обновить список</button></div>
      ${records.length ? records.map(entry => gmCard(entry, onlineIds)).join("") : `<div class="empty">Пока никто не создал запись. Игроку достаточно открыть расширение и сохранить профиль.</div>`}
    </section>`;
}

function render() {
  const isGM = state.role === "GM";
  const tabs = isGM ? `<nav class="tabs"><button class="tab ${state.activeTab === "mine" ? "active" : ""}" data-tab="mine">Мой трекер</button><button class="tab ${state.activeTab === "gm" ? "active" : ""}" data-tab="gm">Обзор мастера</button></nav>` : "";
  if (isGM && !["mine", "gm"].includes(state.activeTab)) state.activeTab = "gm";
  if (!isGM) state.activeTab = "mine";
  const content = state.activeTab === "gm" && isGM ? gmView() : mineView();
  app.innerHTML = `
    <header class="topbar">
      <div class="brand-mark" aria-hidden="true">⛓</div>
      <div class="brand-copy"><h1 class="brand-title">Искушения Асмодея</h1><div class="brand-subtitle">Трекер порчи · Цепи Асмодея</div></div>
      <span class="connection ${state.ready ? "live" : ""}">${state.demo ? "демо" : state.ready ? "синхронизировано" : "подключение"}</span>
    </header>
    ${state.demo ? `<div class="demo-banner">Демонстрационный режим: изменения не сохраняются в комнате Owlbear Rodeo.</div>` : ""}
    ${tabs}
    ${content}
    <div class="footer-note">Порог порчи сверяется по таблице приложения Д. Итоговое определение порчи проводится при достижении Нессуса.</div>
    ${state.toast ? `<div class="toast ${state.toast.error ? "error" : ""}">${escapeHtml(state.toast.message)}</div>` : ""}
  `;
}

async function initializeOwlbear() {
  state.myId = OBR.player.id;
  state.role = await OBR.player.getRole();
  state.myName = await OBR.player.getName() || "Игрок";
  state.roomMeta = await OBR.room.getMetadata();
  state.party = await OBR.party.getPlayers();

  const myKey = keyForPlayer(state.myId);
  if (!state.roomMeta?.[myKey]) {
    const record = defaultRecord(state.myName);
    await OBR.room.setMetadata({ [myKey]: record });
    state.roomMeta = await OBR.room.getMetadata();
  }
  if (!state.roomMeta?.[CONFIG_KEY] && state.role === "GM") {
    await OBR.room.setMetadata({ [CONFIG_KEY]: { patron: "none" } });
    state.roomMeta = await OBR.room.getMetadata();
  }

  state.ready = true;
  state.demo = false;
  state.activeTab = state.role === "GM" ? "gm" : "mine";
  render();

  OBR.room.onMetadataChange((metadata) => {
    const previous = state.roomMeta || {};
    const next = metadata || {};
    const ownKey = keyForPlayer(state.myId);
    const ownChanged = JSON.stringify(previous[ownKey] ?? null) !== JSON.stringify(next[ownKey] ?? null);
    const configChanged = JSON.stringify(previous[CONFIG_KEY] ?? null) !== JSON.stringify(next[CONFIG_KEY] ?? null);
    state.roomMeta = next;
    // Players do not need a full redraw for someone else's private tracker update.
    // This also prevents an incoming update from clearing a form they are editing.
    if ((state.role === "GM" && state.activeTab === "gm") || ownChanged || configChanged) render();
  });
  OBR.party.onChange((players) => {
    state.party = players || [];
    if (state.role === "GM" && state.activeTab === "gm") render();
  });
  OBR.player.onChange(async (player) => {
    state.role = player.role || await OBR.player.getRole();
    state.myName = await OBR.player.getName() || state.myName;
    render();
  });
}

function startDemo() {
  state.demo = true;
  state.ready = false;
  state.role = "GM";
  state.myId = "demo-player";
  state.myName = "Демонстрационный игрок";
  state.demoRecord = {
    ...defaultRecord(state.myName),
    characterName: "Пример персонажа",
    temptations: 3,
    accepted: 2,
    events: [
      { at: Date.now() - 7200000, title: "Сила древнего артефакта", sin: "Гнев", category: "Могущество", accepted: true },
      { at: Date.now() - 3600000, title: "Тайна проклятой души", sin: "Жадность", category: "Знание", accepted: true },
      { at: Date.now() - 1800000, title: "Сделка с рогатым дьяволом", sin: "Предательство", category: "Ролевые цели", accepted: false }
    ]
  };
  state.activeTab = "mine";
  render();
}

app.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    if (form.id === "profileForm") {
      const data = new FormData(form);
      await mutateRecord(state.myId, (record) => ({
        ...record,
        playerName: state.myName,
        characterName: String(data.get("characterName") || "").trim(),
        evil: data.get("evil") === "on",
        seekingCursedSoul: data.get("seekingCursedSoul") === "on"
      }));
      notify("Профиль персонажа сохранён.");
    }
    if (form.id === "temptationForm") {
      const data = new FormData(form);
      const accepted = data.get("accepted") === "on";
      const sin = String(data.get("sin") || SINS[0]);
      const category = String(data.get("category") || CATEGORIES[0]);
      const title = (String(data.get("title") || "").trim() || sin).slice(0, 60);
      await mutateRecord(state.myId, (record) => ({
        ...record,
        temptations: record.temptations + 1,
        accepted: record.accepted + (accepted ? 1 : 0),
        events: [{ at: Date.now(), title, sin, category, accepted }, ...record.events].slice(0, MAX_EVENTS)
      }));
      notify(accepted ? "Искушение записано: +1 отметка, +2 порчи." : "Искушение записано: +1 отметка, порча не увеличилась.");
    }
  } catch (error) {
    console.error(error);
    notify("Не удалось сохранить запись. Проверьте подключение к комнате.", true);
  }
});

app.addEventListener("change", async (event) => {
  if (event.target?.id === "patron" && state.role === "GM") {
    try {
      await saveConfig({ patron: event.target.value });
      notify("Настройка покровителя обновлена для всей группы.");
    } catch (error) {
      console.error(error);
      notify("Не удалось изменить покровителя.", true);
    }
  }
});

app.addEventListener("click", async (event) => {
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    state.activeTab = tab.dataset.tab;
    render();
    return;
  }
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  try {
    if (action === "refresh") {
      state.roomMeta = await OBR.room.getMetadata();
      state.party = await OBR.party.getPlayers();
      render();
      return;
    }
    if (action === "gm-temptations" && state.role === "GM") {
      const id = button.dataset.player;
      const delta = Number(button.dataset.delta) || 0;
      await mutateRecord(id, (record) => ({
        ...record,
        temptations: Math.max(0, record.temptations + delta),
        events: [{ at: Date.now(), title: `Коррекция мастера: ${delta > 0 ? "+1 искушение" : "−1 искушение"}`, kind: "adjustment", accepted: false }, ...record.events].slice(0, MAX_EVENTS)
      }));
      notify("Счётчик искушений скорректирован.");
    }
    if (action === "gm-corruption" && state.role === "GM") {
      const id = button.dataset.player;
      const delta = Number(button.dataset.delta) || 0;
      await mutateRecord(id, (record) => ({
        ...record,
        manualCorruption: record.manualCorruption + delta,
        events: [{ at: Date.now(), title: `Коррекция мастера: ${delta > 0 ? "+1 очко порчи" : "−1 очко порчи"}`, kind: "adjustment", accepted: false }, ...record.events].slice(0, MAX_EVENTS)
      }));
      notify("Очки порчи скорректированы.");
    }
    if (action === "gm-reset" && state.role === "GM") {
      const id = button.dataset.player;
      const current = recordsFromMetadata(state.roomMeta).find(entry => entry.id === id)?.record;
      const character = current?.characterName || "этого персонажа";
      if (!window.confirm(`Сбросить счётчики и историю для ${character}? Профиль и начальные условия сохранятся.`)) return;
      await mutateRecord(id, (record) => ({ ...record, temptations: 0, accepted: 0, manualCorruption: 0, events: [] }));
      notify("Счётчики сброшены; профиль сохранён.");
    }
  } catch (error) {
    console.error(error);
    notify("Не удалось выполнить действие. Проверьте подключение и права в комнате.", true);
  }
});

if (OBR.isAvailable) {
  OBR.onReady(() => initializeOwlbear().catch((error) => {
    console.error("Asmodean tracker failed to initialize", error);
    app.innerHTML = `<section class="panel"><h2 class="panel-title">Не удалось подключиться к Owlbear Rodeo</h2><p class="panel-note">Перезагрузите расширение или проверьте, что оно включено в этой комнате.</p></section>`;
  }));
} else {
  startDemo();
}
