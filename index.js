const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || "its_verify_token";
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || "";
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || "";
const WHATSAPP_API_VERSION = process.env.WHATSAPP_API_VERSION || "v21.0";
const TYPEBOT_URL = (process.env.TYPEBOT_URL || "https://typebot.co").replace(/\/+$/, "");
const TYPEBOT_PUBLIC_ID = process.env.TYPEBOT_PUBLIC_ID || "my-typebot-nmrmeyt";

// Guarda sessionId por número de teléfono para continuar la conversación en Typebot
const sessions = new Map();

function extractMessagesFromTypebotResponse(data) {
  const messages = data?.messages || [];
  const texts = [];

  for (const item of messages) {
    const richText = item?.content?.richText;
    if (Array.isArray(richText) && richText.length > 0) {
      const flatText = richText
        .map((block) =>
          (block?.children || [])
            .map((child) => child?.text || "")
            .join("")
        )
        .join("\n")
        .trim();
      if (flatText) {
        texts.push(flatText);
        continue;
      }
    }

    const plainText = item?.content?.text;
    if (typeof plainText === "string" && plainText.trim()) {
      texts.push(plainText.trim());
    }
  }

  return texts;
}

async function sendWhatsAppText(to, body) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID || !body) return;

  await axios.post(
    `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body },
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        "Content-Type": "application/json",
      },
    }
  );
}

// Verificación del webhook de Meta
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

// Recepción de mensajes de WhatsApp y reenvío a Typebot
app.post("/webhook", async (req, res) => {
  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const message = value?.messages?.[0];

    // Ignorar statuses (delivered, read, sent) u otros eventos sin mensaje entrante
    if (!message) {
      return res.sendStatus(200);
    }

    const from = message.from;
    const text =
      message?.text?.body ||
      message?.interactive?.button_reply?.title ||
      message?.interactive?.list_reply?.title ||
      "";

    if (!from) {
      return res.sendStatus(200);
    }

    let sessionId = sessions.get(from);
    let typebotData;

    if (!sessionId) {
      const startUrl = `${TYPEBOT_URL}/api/v1/typebots/${TYPEBOT_PUBLIC_ID}/startChat`;
      const startPayload = text ? { message: text } : {};

      const startResp = await axios.post(startUrl, startPayload, {
        headers: { "Content-Type": "application/json" },
      });

      typebotData = startResp.data;
      sessionId = typebotData?.sessionId;
      if (sessionId) {
        sessions.set(from, sessionId);
      }
    } else {
      const continueUrl = `${TYPEBOT_URL}/api/v1/sessions/${sessionId}/continueChat`;
      try {
        const contResp = await axios.post(
          continueUrl,
          { message: text || " " },
          { headers: { "Content-Type": "application/json" } }
        );
        typebotData = contResp.data;
      } catch (sessionErr) {
        // Si la sesión expiró o devolvió 400/404, reinicia una vez con startChat
        sessions.delete(from);
        const startUrl = `${TYPEBOT_URL}/api/v1/typebots/${TYPEBOT_PUBLIC_ID}/startChat`;
        const startResp = await axios.post(
          startUrl,
          text ? { message: text } : {},
          { headers: { "Content-Type": "application/json" } }
        );
        typebotData = startResp.data;
        sessionId = typebotData?.sessionId;
        if (sessionId) {
          sessions.set(from, sessionId);
        }
      }
    }

    const replies = extractMessagesFromTypebotResponse(typebotData);
    for (const replyText of replies) {
      await sendWhatsAppText(from, replyText);
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error("Webhook error:", {
      status: err?.response?.status,
      data: err?.response?.data,
      message: err?.message,
    });
    // Responder 200 evita reintentos infinitos de Meta mientras depuras
    return res.sendStatus(200);
  }
});

app.get("/", (req, res) => {
  res.status(200).send("WhatsApp Typebot Bridge running");
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
