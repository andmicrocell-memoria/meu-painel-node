const serverStatus = document.getElementById("server-status");
const modelName = document.getElementById("model-name");
const geminiStatus = document.getElementById("gemini-status");
const chatForm = document.getElementById("chat-form");
const messageInput = document.getElementById("message");
const chatLog = document.getElementById("chat-log");
const quickActions = document.getElementById("quick-actions");
const operatorModeInput = document.getElementById("operator-mode");
const agentProfileInput = document.getElementById("agent-profile");
const basePromptInput = document.getElementById("base-prompt");
const savePromptButton = document.getElementById("save-prompt");
const tokenInput = document.getElementById("panel-token");
const saveTokenButton = document.getElementById("save-token");
const clearChatButton = document.getElementById("clear-chat");
let attachmentInput = document.getElementById("attachment-input");
let attachFileButton = document.getElementById("attach-file");
let attachmentList = document.getElementById("attachment-list");

const HISTORY_KEY = "agent_chat_history_v2";
const MODE_KEY = "agent_operator_mode_v2";
const PROFILE_KEY = "agent_profile_v2";
const BASE_PROMPT_KEY = "agent_base_prompt_v2";
const MAX_HISTORY_ITEMS = 60;
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 1024 * 1024;
const MAX_ATTACHMENT_TEXT_CHARS = 12000;

const PROFILE_PROMPTS = {
  support: "Atendimento humano e direto. Evite frases padrao e foque no que ajuda agora.",
  technical: "Diagnostico objetivo com causa provavel, teste rapido e correcao pratica.",
  management: "Visao de decisao com prioridade real, risco real e proximo passo curto.",
};

let history = [];
let pendingAttachments = [];

function ensureAttachmentControls() {
  if (!chatForm) return;

  const inputRow = chatForm.querySelector(".input-row");
  if (!inputRow) return;

  let controls = chatForm.querySelector(".chat-controls");

  if (!controls) {
    controls = document.createElement("div");
    controls.className = "chat-controls";
    inputRow.append(controls);
  }

  if (!attachmentInput) {
    attachmentInput = document.createElement("input");
    attachmentInput.id = "attachment-input";
    attachmentInput.type = "file";
    attachmentInput.multiple = true;
    attachmentInput.hidden = true;
    controls.prepend(attachmentInput);
  }

  if (!attachFileButton) {
    attachFileButton = document.createElement("button");
    attachFileButton.id = "attach-file";
    attachFileButton.type = "button";
    attachFileButton.className = "ghost attach-btn";
    attachFileButton.textContent = "Anexar arquivos";
    controls.prepend(attachFileButton);
  }

  if (!chatForm.querySelector("button[type='submit']")) {
    const sendButton = document.createElement("button");
    sendButton.type = "submit";
    sendButton.textContent = "Enviar";
    controls.append(sendButton);
  }

  if (!attachmentList) {
    attachmentList = document.createElement("div");
    attachmentList.id = "attachment-list";
    attachmentList.className = "attachment-list";
    attachmentList.setAttribute("aria-live", "polite");
    inputRow.append(attachmentList);
  }
}

function scrollChatToBottom() {
  if (!chatLog) return;

  requestAnimationFrame(() => {
    chatLog.scrollTop = chatLog.scrollHeight;
    const lastMessage = chatLog.lastElementChild;
    if (lastMessage && typeof lastMessage.scrollIntoView === "function") {
      lastMessage.scrollIntoView({ block: "end" });
    }
  });
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function canReadFileAsText(file) {
  const type = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "").toLowerCase();

  if (type.startsWith("text/")) return true;
  if (/(json|xml|csv|javascript|x-sh|x-httpd-php)/.test(type)) return true;
  return /\.(txt|md|json|csv|xml|log|js|ts|html|css|sql|py|yml|yaml|env)$/i.test(name);
}

async function parseAttachment(file) {
  const base = {
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    kind: "binary",
    textPreview: "",
    truncated: false,
  };

  if (file.size > MAX_ATTACHMENT_BYTES) {
    return {
      ...base,
      skipped: true,
      reason: `Arquivo ${file.name} ignorado: acima de ${formatBytes(MAX_ATTACHMENT_BYTES)}.`,
    };
  }

  if (!canReadFileAsText(file)) {
    return base;
  }

  try {
    const text = await file.text();
    const trimmed = text.slice(0, MAX_ATTACHMENT_TEXT_CHARS);

    return {
      ...base,
      kind: "text",
      textPreview: trimmed,
      truncated: text.length > MAX_ATTACHMENT_TEXT_CHARS,
    };
  } catch {
    return {
      ...base,
      skipped: true,
      reason: `Nao foi possivel ler ${file.name}.`,
    };
  }
}

function renderPendingAttachments() {
  if (!attachmentList) return;

  attachmentList.innerHTML = "";

  for (const [index, file] of pendingAttachments.entries()) {
    const item = document.createElement("span");
    item.className = "attachment-item";
    item.textContent = `${file.name} (${formatBytes(file.size)})`;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attachment-remove";
    remove.dataset.index = String(index);
    remove.textContent = "x";

    item.append(remove);
    attachmentList.append(item);
  }
}

function clearPendingAttachments() {
  pendingAttachments = [];
  if (attachmentInput) {
    attachmentInput.value = "";
  }
  renderPendingAttachments();
}

function apiHeaders() {
  const headers = { "Content-Type": "application/json" };
  const token = localStorage.getItem("panel_token");

  if (token) {
    headers["x-panel-token"] = token;
  }

  return headers;
}

function addMessage(role, content, options = {}) {
  const item = document.createElement("div");
  item.className = `msg ${role}`;
  item.textContent = content;

  if (role === "ai" && options.messageId) {
    item.dataset.messageId = options.messageId;

    const feedback = document.createElement("div");
    feedback.className = "msg-feedback";

    const good = document.createElement("button");
    good.type = "button";
    good.className = "feedback-btn";
    good.dataset.rating = "good";
    good.textContent = "Util";

    const bad = document.createElement("button");
    bad.type = "button";
    bad.className = "feedback-btn";
    bad.dataset.rating = "bad";
    bad.textContent = "Nao util";

    feedback.append(good, bad);
    item.append(feedback);
  }

  chatLog.append(item);
  scrollChatToBottom();

  return item;
}

function persistHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY_ITEMS)));
}

function pushHistory(role, content, extra = {}) {
  history.push({ role, content, at: new Date().toISOString(), ...extra });
  if (history.length > MAX_HISTORY_ITEMS) {
    history = history.slice(history.length - MAX_HISTORY_ITEMS);
  }
  persistHistory();
}

function renderHistory() {
  chatLog.innerHTML = "";
  for (const entry of history) {
    const item = addMessage(entry.role, entry.content, { messageId: entry.messageId });

    if (entry.feedback && item) {
      const button = item.querySelector(`.feedback-btn[data-rating='${entry.feedback}']`);
      if (button) {
        button.classList.add("active");
      }
    }
  }

  scrollChatToBottom();
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    history = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(history)) history = [];

    // Migration for old reverse-ordered history snapshots.
    if (history.length > 1) {
      const firstAt = Date.parse(history[0]?.at || "");
      const lastAt = Date.parse(history[history.length - 1]?.at || "");
      if (Number.isFinite(firstAt) && Number.isFinite(lastAt) && firstAt > lastAt) {
        history.reverse();
        persistHistory();
      }
    }
  } catch {
    history = [];
  }
  renderHistory();
}

function loadTokenAndMode() {
  const token = localStorage.getItem("panel_token") || "";
  const modeRaw = localStorage.getItem(MODE_KEY);
  const profile = localStorage.getItem(PROFILE_KEY) || "support";
  let basePrompt = localStorage.getItem(BASE_PROMPT_KEY) || "";

  // Clear old rigid templates that make the model sound repetitive.
  if (
    /situation|next step|me diga prioridade|acao agora|vou executar com foco|o que vou fazer|validacao|proximo passo/i.test(
      basePrompt
    )
  ) {
    basePrompt = "";
    localStorage.removeItem(BASE_PROMPT_KEY);
  }

  tokenInput.value = token;
  operatorModeInput.checked = modeRaw !== "off";
  agentProfileInput.value = profile;
  basePromptInput.value = basePrompt;
}

function buildConversationContext(limit = 5) {
  const recentTurns = history
    .filter((entry) => entry && entry.role === "user")
    .slice(-limit)
    .map((entry) => `Usuario: ${entry.content}`);

  return recentTurns.join("\n");
}

function normalizeForCompare(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isRepeatedReply(candidate) {
  const lastAi = [...history].reverse().find((entry) => entry.role === "ai");
  if (!lastAi || !lastAi.content) return false;

  const a = normalizeForCompare(lastAi.content);
  const b = normalizeForCompare(candidate);
  if (!a || !b) return false;

  if (a === b) return true;

  const minLen = Math.min(a.length, b.length);
  if (minLen >= 40 && (a.includes(b) || b.includes(a))) {
    return true;
  }

  return false;
}

function isRigidTemplateReply(text) {
  const normalized = normalizeForCompare(text);
  if (!normalized) return false;

  const markers = [
    "o que vou fazer",
    "passos",
    "validacao",
    "proximo passo",
    "entendido",
    "vou tratar isso agora de forma operacional",
  ];

  const markerHits = markers.filter((marker) => normalized.includes(marker)).length;
  return markerHits >= 3;
}

function hasRigidPromptTemplate(text) {
  const normalized = normalizeForCompare(text);
  if (!normalized) return false;

  return (
    /o que vou fazer|passos|validacao|proximo passo|situation|next step/.test(normalized) &&
    /template|fixo|padrao|estrutura|modelo/.test(normalized)
  );
}

function buildPrompt(rawMessage) {
  const profile = agentProfileInput.value || "support";
  const profilePrompt = PROFILE_PROMPTS[profile] || PROFILE_PROMPTS.support;
  const basePrompt = basePromptInput.value.trim();
  const context = buildConversationContext();

  const commonGuidelines = [
    "Idioma: portugues do Brasil.",
    "Tom: natural, humano e direto, sem frases roboticas.",
    "Foque em resolver o pedido com passos praticos e curtos.",
    "Nao invente dados; quando faltar contexto, indique rapidamente o que falta.",
    "Evite abrir sempre com 'Entendido' e nao repita blocos prontos.",
    "Nao use moldes fixos como 'O que vou fazer', 'Passos', 'Validacao' e 'Proximo passo' sem pedido explicito.",
  ];

  if (!operatorModeInput.checked) {
    return [
      basePrompt,
      `Perfil ativo: ${profile}`,
      profilePrompt,
      ...commonGuidelines,
      context ? "" : "",
      context ? "Contexto recente da conversa:" : "",
      context,
      "",
      `Pedido atual do usuario: ${rawMessage}`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    basePrompt,
    `Perfil ativo: ${profile}`,
    profilePrompt,
    ...commonGuidelines,
    "Modo operador: priorize decisao e execucao.",
    "Estruture somente quando fizer sentido para o objetivo atual.",
    context ? "" : "",
    context ? "Contexto recente da conversa:" : "",
    context,
    "",
    `Pedido atual do usuario: ${rawMessage}`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function sendFeedback(messageId, rating) {
  const payload = {
    messageId,
    rating,
    profile: agentProfileInput.value || "support",
  };

  const response = await fetch("/api/feedback", {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error("Falha ao enviar feedback");
  }
}

async function loadStatus() {
  try {
    const health = await fetch("/api/health");
    if (!health.ok) throw new Error("Endpoint de status indisponivel");

    const data = await health.json();
    serverStatus.textContent = data.status === "ok" ? "Online" : "Offline";
    serverStatus.style.color = data.status === "ok" ? "var(--ok)" : "var(--danger)";
    modelName.textContent = data.model || "-";
    geminiStatus.textContent = data.geminiConfigured ? "Configurada" : "Chave ausente";
    geminiStatus.style.color = data.geminiConfigured ? "var(--ok)" : "var(--danger)";
  } catch (err) {
    serverStatus.textContent = "Offline";
    serverStatus.style.color = "var(--danger)";
    geminiStatus.textContent = "Desconhecido";
    addMessage("error", `Falha ao verificar status: ${err.message}`);
  }
}

chatForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const message = messageInput.value.trim();
  if (!message && pendingAttachments.length === 0) return;

  const outgoingMessage = message || "Analise os anexos enviados e me passe os pontos principais.";

  addMessage("user", outgoingMessage);
  pushHistory("user", outgoingMessage);
  messageInput.value = "";

  const submitButton = chatForm.querySelector("button[type='submit']");
  submitButton.disabled = true;

  try {
    const response = await fetch("/api/ai/message", {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        message: buildPrompt(outgoingMessage),
        attachments: pendingAttachments,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Falha na requisicao");
    }

    let reply = data.reply || "Nenhuma resposta de texto recebida.";

    // One automatic retry when the model repeats the previous answer or uses a rigid template.
    if (isRepeatedReply(reply) || isRigidTemplateReply(reply)) {
      const retryResponse = await fetch("/api/ai/message", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          message: `${buildPrompt(outgoingMessage)}\n\nA resposta anterior ficou artificial. Responda de forma natural, sem os blocos 'O que vou fazer', 'Passos', 'Validacao' e 'Proximo passo', e va direto ao pedido.`,
        }),
      });

      const retryData = await retryResponse.json();
      if (retryResponse.ok && retryData.reply) {
        reply = retryData.reply;
      }
    }

    const messageId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    addMessage("ai", reply, { messageId });
    pushHistory("ai", reply, { messageId, feedback: "" });
    clearPendingAttachments();
  } catch (err) {
    const errorText = `Falha na requisicao da IA: ${err.message}`;
    addMessage("error", errorText);
    pushHistory("error", errorText);
  } finally {
    submitButton.disabled = false;
  }
});

quickActions?.addEventListener("click", (event) => {
  const target = event.target.closest("button.quick[data-command]");
  if (!target) return;

  messageInput.value = target.dataset.command || "";
  messageInput.focus();
});

function bindAttachmentEvents() {
  if (attachFileButton && !attachFileButton.dataset.bound) {
    attachFileButton.addEventListener("click", () => {
      if (attachmentInput) {
        attachmentInput.click();
      }
    });
    attachFileButton.dataset.bound = "1";
  }

  if (attachmentInput && !attachmentInput.dataset.bound) {
    attachmentInput.addEventListener("change", async () => {
      const selected = Array.from(attachmentInput.files || []);
      if (!selected.length) return;

      const slots = Math.max(0, MAX_ATTACHMENTS - pendingAttachments.length);
      if (slots === 0) {
        addMessage("meta", `Limite de ${MAX_ATTACHMENTS} anexos por mensagem.`);
        return;
      }

      const filesToProcess = selected.slice(0, slots);
      const parsed = await Promise.all(filesToProcess.map((file) => parseAttachment(file)));

      for (const file of parsed) {
        if (file.skipped) {
          addMessage("meta", file.reason || `Arquivo ${file.name} ignorado.`);
          continue;
        }
        pendingAttachments.push(file);
      }

      if (selected.length > slots) {
        addMessage("meta", `Apenas ${MAX_ATTACHMENTS} anexos sao permitidos por envio.`);
      }

      renderPendingAttachments();
      attachmentInput.value = "";
    });
    attachmentInput.dataset.bound = "1";
  }

  if (attachmentList && !attachmentList.dataset.bound) {
    attachmentList.addEventListener("click", (event) => {
      const target = event.target.closest("button.attachment-remove[data-index]");
      if (!target) return;

      const index = Number(target.dataset.index);
      if (!Number.isInteger(index) || index < 0) return;

      pendingAttachments.splice(index, 1);
      renderPendingAttachments();
    });
    attachmentList.dataset.bound = "1";
  }
}

saveTokenButton?.addEventListener("click", () => {
  const token = tokenInput.value.trim();

  if (token) {
    localStorage.setItem("panel_token", token);
    addMessage("meta", "Token salvo localmente neste navegador.");
    pushHistory("meta", "Token salvo localmente neste navegador.");
  } else {
    localStorage.removeItem("panel_token");
    addMessage("meta", "Token removido do armazenamento local do navegador.");
    pushHistory("meta", "Token removido do armazenamento local do navegador.");
  }
});

savePromptButton?.addEventListener("click", () => {
  const basePrompt = basePromptInput.value.trim();

  if (hasRigidPromptTemplate(basePrompt)) {
    const text = "Base prompt bloqueado por estrutura fixa. Escreva instrucoes naturais e sem template.";
    addMessage("meta", text);
    pushHistory("meta", text);
    return;
  }

  localStorage.setItem(BASE_PROMPT_KEY, basePrompt);
  const text = "Prompt base salvo.";
  addMessage("meta", text);
  pushHistory("meta", text);
});

operatorModeInput?.addEventListener("change", () => {
  localStorage.setItem(MODE_KEY, operatorModeInput.checked ? "on" : "off");
  const text = operatorModeInput.checked
    ? "Modo operador ativado."
    : "Modo operador desativado.";
  addMessage("meta", text);
  pushHistory("meta", text);
});

agentProfileInput?.addEventListener("change", () => {
  localStorage.setItem(PROFILE_KEY, agentProfileInput.value);
  const labelByValue = {
    support: "Suporte",
    technical: "Tecnico",
    management: "Gestao",
  };
  const profileLabel = labelByValue[agentProfileInput.value] || agentProfileInput.value;
  const text = `Perfil alterado para ${profileLabel}.`;
  addMessage("meta", text);
  pushHistory("meta", text);
});

clearChatButton?.addEventListener("click", () => {
  history = [];
  persistHistory();
  renderHistory();
  addMessage("meta", "Historico do chat limpo.");
  pushHistory("meta", "Historico do chat limpo.");
});

chatLog?.addEventListener("click", async (event) => {
  const target = event.target.closest("button.feedback-btn");
  if (!target) return;

  const parentMessage = target.closest(".msg.ai[data-message-id]");
  if (!parentMessage) return;

  const messageId = parentMessage.dataset.messageId;
  const rating = target.dataset.rating;

  if (!messageId || !rating) return;

  try {
    await sendFeedback(messageId, rating);

    parentMessage
      .querySelectorAll(".feedback-btn")
      .forEach((button) => button.classList.remove("active"));
    target.classList.add("active");

    const idx = history.findIndex((entry) => entry.messageId === messageId);
    if (idx >= 0) {
      history[idx].feedback = rating;
      persistHistory();
    }
  } catch {
    addMessage("error", "Nao foi possivel salvar o feedback.");
  }
});

ensureAttachmentControls();
bindAttachmentEvents();
loadTokenAndMode();
loadHistory();
loadStatus();
