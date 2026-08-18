const express = require("express");
const path = require("path");
const dotenv = require("dotenv");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const { GoogleGenAI } = require("@google/genai");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const panelToken = process.env.PANEL_TOKEN || "";
const allowedOrigin = process.env.ALLOWED_ORIGIN || "*";
const rateLimitMax = Number(process.env.RATE_LIMIT_MAX || 200);
const appBaseUrl = process.env.APP_BASE_URL || "https://app.andmicrocell.com.br";
const enforceCanonicalHost = process.env.ENFORCE_CANONICAL_HOST === "true";
const allowedOrigins = allowedOrigin
	.split(",")
	.map((origin) => origin.trim())
	.filter(Boolean);
const canonicalHost = new URL(appBaseUrl).host;

const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;
const auditLogs = [];

const apiLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	max: rateLimitMax,
	standardHeaders: true,
	legacyHeaders: false,
});

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_PREVIEW = 5000;

function sanitizeAttachments(raw) {
	if (!Array.isArray(raw)) {
		return [];
	}

	return raw.slice(0, MAX_ATTACHMENTS).map((item) => {
		const name = typeof item?.name === "string" ? item.name.slice(0, 120) : "arquivo-sem-nome";
		const type = typeof item?.type === "string" ? item.type.slice(0, 120) : "application/octet-stream";
		const size = Number.isFinite(item?.size) ? Number(item.size) : 0;
		const kind = item?.kind === "text" ? "text" : "binary";
		const textPreview = typeof item?.textPreview === "string" ? item.textPreview.slice(0, MAX_ATTACHMENT_PREVIEW) : "";
		const truncated = Boolean(item?.truncated);

		return { name, type, size, kind, textPreview, truncated };
	});
}

function buildAttachmentsContext(attachments) {
	if (!attachments.length) {
		return "";
	}

	const chunks = attachments.map((file, index) => {
		const header = `Anexo ${index + 1}: ${file.name} (${file.type}, ${file.size} bytes)`;
		if (file.kind !== "text" || !file.textPreview) {
			return `${header}\nConteudo textual indisponivel. Use o nome/tipo para orientar a analise.`;
		}

		const previewLabel = file.truncated
			? "Trecho do arquivo (cortado):"
			: "Conteudo do arquivo:";

		return `${header}\n${previewLabel}\n${file.textPreview}`;
	});

	return `Arquivos anexados pelo usuario:\n${chunks.join("\n\n")}`;
}

function pushAudit(event, data = {}) {
	auditLogs.unshift({
		event,
		at: new Date().toISOString(),
		...data,
	});

	if (auditLogs.length > 200) {
		auditLogs.length = 200;
	}
}

function verifyPanelToken(req, res, next) {
	if (!panelToken) {
		return next();
	}

	const headerToken = req.get("x-panel-token") || "";
	const authHeader = req.get("authorization") || "";
	const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

	if (headerToken === panelToken || bearerToken === panelToken) {
		return next();
	}

	return res.status(401).json({
		error: "Unauthorized",
		details: "Set x-panel-token header or Bearer token.",
	});
}

function isOriginAllowed(origin) {
	if (allowedOrigins.includes("*")) {
		return true;
	}

	return allowedOrigins.includes(origin);
}

function enforceHostRedirect(req, res, next) {
	if (!enforceCanonicalHost) {
		return next();
	}

	const currentHost = req.get("host") || "";
	if (!currentHost || currentHost === canonicalHost) {
		return next();
	}

	const target = new URL(appBaseUrl);
	target.pathname = req.originalUrl;

	return res.redirect(308, target.toString());
}

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(
	cors({
		origin: (origin, callback) => {
			if (!origin || isOriginAllowed(origin)) {
				return callback(null, true);
			}

			return callback(new Error("CORS blocked for this origin."));
		},
		credentials: true,
	})
);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use("/api", apiLimiter);
app.use(enforceHostRedirect);
app.use(
	express.static(path.join(__dirname, "public"), {
		etag: false,
		lastModified: false,
		maxAge: 0,
		setHeaders: (res) => {
			res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
			res.setHeader("Pragma", "no-cache");
			res.setHeader("Expires", "0");
		},
	})
);

app.get("/api/health", (req, res) => {
	res.json({
		status: "ok",
		model,
		geminiConfigured: Boolean(apiKey),
		tokenProtectionEnabled: Boolean(panelToken),
		appBaseUrl,
		enforceCanonicalHost,
		now: new Date().toISOString(),
	});
});

app.get("/api/config", (req, res) => {
	res.json({
		model,
		geminiConfigured: Boolean(apiKey),
		appBaseUrl,
		enforceCanonicalHost,
		allowedOrigins,
	});
});

app.get("/api/status", (req, res) => {
	res.json({ status: "Painel Node.js ativo e operando!" });
});

app.get("/api/logs", verifyPanelToken, (req, res) => {
	res.json({ logs: auditLogs.slice(0, 100) });
});

app.post("/api/feedback", verifyPanelToken, (req, res) => {
	const messageId = typeof req.body?.messageId === "string" ? req.body.messageId.trim() : "";
	const rating = typeof req.body?.rating === "string" ? req.body.rating.trim() : "";
	const profile = typeof req.body?.profile === "string" ? req.body.profile.trim() : "";

	if (!messageId || !["good", "bad"].includes(rating)) {
		return res.status(400).json({
			error: "Invalid feedback payload",
		});
	}

	pushAudit("message_feedback", {
		ip: req.ip,
		messageId,
		rating,
		profile,
	});

	return res.json({ ok: true });
});

app.post("/api/comando", verifyPanelToken, async (req, res) => {
	try {
		if (!ai) {
			pushAudit("comando_error", { reason: "gemini_not_configured", ip: req.ip });

			return res.status(500).json({
				sucesso: false,
				erro: "Gemini nao configurada. Defina GEMINI_API_KEY no .env.",
			});
		}

		const comando = typeof req.body?.comando === "string" ? req.body.comando.trim() : "";

		if (!comando) {
			pushAudit("comando_error", { reason: "missing_comando", ip: req.ip });

			return res.status(400).json({
				sucesso: false,
				erro: "Campo 'comando' e obrigatorio.",
			});
		}

		console.log(`> Recebido do painel: "${comando}"`);

		const response = await ai.models.generateContent({
			model,
			contents: `Processe este comando vindo do painel: "${comando}"`,
		});

		pushAudit("comando_success", {
			ip: req.ip,
			inputLength: comando.length,
		});

		return res.json({
			sucesso: true,
			resposta: response.text || "Sem resposta de texto da IA.",
		});
	} catch (error) {
		console.error("Erro no processamento:", error);
		pushAudit("comando_error", {
			reason: "exception",
			ip: req.ip,
			details: error?.message || "unknown",
		});

		return res.status(500).json({
			sucesso: false,
			erro: "Falha ao processar comando.",
		});
	}
});

app.post("/api/ai/message", verifyPanelToken, async (req, res) => {
	try {
		if (!ai) {
			pushAudit("message_error", { reason: "gemini_not_configured", ip: req.ip });

			return res.status(500).json({
				error: "Gemini API key not configured. Set GEMINI_API_KEY or GOOGLE_API_KEY.",
			});
		}

		const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
		const attachments = sanitizeAttachments(req.body?.attachments);

		if (!message && attachments.length === 0) {
			pushAudit("message_error", { reason: "missing_message", ip: req.ip });

			return res.status(400).json({ error: "message or attachments are required" });
		}

		const effectiveMessage =
			message || "Analise os anexos enviados e responda com os pontos principais e a melhor acao inicial.";

		const systemContext = [
			"Voce e a Agente operacional da Andmicrocell.",
			"Responda em portugues do Brasil com linguagem natural, humana e direta.",
			"Nao use blocos fixos como: 'O que vou fazer', 'Passos', 'Validacao', 'Proximo passo', a menos que o usuario peca explicitamente esse formato.",
			"Evite abrir sempre com 'Entendido'. Va direto ao pedido e personalize a resposta para o contexto da mensagem.",
			"Quando faltar contexto, faca no maximo 1 pergunta objetiva e, em seguida, ofereca uma primeira acao pratica.",
		].join(" ");

		const attachmentsContext = buildAttachmentsContext(attachments);
		const fullPrompt = attachmentsContext ? `${effectiveMessage}\n\n${attachmentsContext}` : effectiveMessage;

		const response = await ai.models.generateContent({
			model,
			contents: `${systemContext}\n\n${fullPrompt}`,
			config: {
				temperature: 1,
				topP: 0.95,
			},
		});

		pushAudit("message_success", {
			ip: req.ip,
			inputLength: effectiveMessage.length,
			attachments: attachments.length,
		});

		return res.json({
			reply: response.text || "No response text returned by the model.",
			model,
			createdAt: new Date().toISOString(),
		});
	} catch (error) {
		console.error("Gemini request failed:", error);
		pushAudit("message_error", {
			reason: "exception",
			ip: req.ip,
			details: error?.message || "unknown",
		});

		return res.status(500).json({
			error: "Gemini request failed",
			details: error?.message || "Unknown error",
		});
	}
});

app.use((req, res) => {
	res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
	res.setHeader("Pragma", "no-cache");
	res.setHeader("Expires", "0");
	res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => console.log(`Rodando na porta ${PORT}`));
