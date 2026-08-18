const express = require("express");
const path = require("path");
const dotenv = require("dotenv");
const { GoogleGenAI } = require("@google/genai");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (req, res) => {
	res.json({
		status: "ok",
		model,
		geminiConfigured: Boolean(apiKey),
		now: new Date().toISOString(),
	});
});

app.get("/api/config", (req, res) => {
	res.json({
		model,
		geminiConfigured: Boolean(apiKey),
	});
});

app.get("/api/status", (req, res) => {
	res.json({ status: "Painel Node.js ativo e operando!" });
});

app.post("/api/comando", async (req, res) => {
	try {
		if (!ai) {
			return res.status(500).json({
				sucesso: false,
				erro: "Gemini nao configurada. Defina GEMINI_API_KEY no .env.",
			});
		}

		const comando = typeof req.body?.comando === "string" ? req.body.comando.trim() : "";

		if (!comando) {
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

		return res.json({
			sucesso: true,
			resposta: response.text || "Sem resposta de texto da IA.",
		});
	} catch (error) {
		console.error("Erro no processamento:", error);
		return res.status(500).json({
			sucesso: false,
			erro: "Falha ao processar comando.",
		});
	}
});

app.post("/api/ai/message", async (req, res) => {
	try {
		if (!ai) {
			return res.status(500).json({
				error: "Gemini API key not configured. Set GEMINI_API_KEY or GOOGLE_API_KEY.",
			});
		}

		const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";

		if (!message) {
			return res.status(400).json({ error: "message is required" });
		}

		const systemContext =
			"You are the operational AI for Andmicrocell. Keep answers concise, practical, and action-oriented.";

		const response = await ai.models.generateContent({
			model,
			contents: `${systemContext}\n\nUser request: ${message}`,
		});

		return res.json({
			reply: response.text || "No response text returned by the model.",
			model,
			createdAt: new Date().toISOString(),
		});
	} catch (error) {
		console.error("Gemini request failed:", error);
		return res.status(500).json({
			error: "Gemini request failed",
			details: error?.message || "Unknown error",
		});
	}
});

app.use((req, res) => {
	res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => console.log(`Rodando na porta ${PORT}`));
