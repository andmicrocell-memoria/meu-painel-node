const serverStatus = document.getElementById("server-status");
const modelName = document.getElementById("model-name");
const geminiStatus = document.getElementById("gemini-status");
const chatForm = document.getElementById("chat-form");
const messageInput = document.getElementById("message");
const chatLog = document.getElementById("chat-log");

function addMessage(role, content) {
  const item = document.createElement("div");
  item.className = `msg ${role}`;
  item.textContent = content;
  chatLog.prepend(item);
}

async function loadStatus() {
  try {
    const health = await fetch("/api/health");
    if (!health.ok) throw new Error("Health endpoint unavailable");

    const data = await health.json();
    serverStatus.textContent = data.status === "ok" ? "Online" : "Offline";
    serverStatus.style.color = data.status === "ok" ? "var(--ok)" : "var(--danger)";
    modelName.textContent = data.model || "-";
    geminiStatus.textContent = data.geminiConfigured ? "Configured" : "Missing key";
    geminiStatus.style.color = data.geminiConfigured ? "var(--ok)" : "var(--danger)";
  } catch (err) {
    serverStatus.textContent = "Offline";
    serverStatus.style.color = "var(--danger)";
    geminiStatus.textContent = "Unknown";
    addMessage("error", `Status check failed: ${err.message}`);
  }
}

chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const message = messageInput.value.trim();
  if (!message) return;

  addMessage("user", message);
  messageInput.value = "";

  const submitButton = chatForm.querySelector("button");
  submitButton.disabled = true;

  try {
    const response = await fetch("/api/ai/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Request failed");
    }

    addMessage("ai", data.reply || "No response text received.");
  } catch (err) {
    addMessage("error", `AI request failed: ${err.message}`);
  } finally {
    submitButton.disabled = false;
  }
});

loadStatus();
