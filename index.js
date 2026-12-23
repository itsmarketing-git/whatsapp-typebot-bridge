const express = require("express");
const axios = require("axios");

const app = express();
app.use(express.json());

const VERIFY_TOKEN = process.env.VERIFY_TOKEN || "its_verify_token";
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || "";
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || "";
const TYPEBOT_URL = process.env.TYPEBOT_URL || "https://typebot.co";
const TYPEBOT_PUBLIC_ID = process.env.TYPEBOT_PUBLIC_ID || "my-typebot-nmrmeyt";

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
    const message = change?.value?.messages?.[0];

    if (!message) {
      return res.sendStatus(200);
    }

    const from = message.from;
    const text = message.text?.body || "";

    const typebotResp = await axios.post(
      `${TYPEBOT_URL}/api/v1/typebots/${TYPEBOT_PUBLIC_ID}/startChat`,
      { message: text }
    );

    const replies = typebotResp.data?.messages || [];
    for (const item of replies) {
      const contentText =
        item?.content?.richText?.[0]?.children?.[0]?.text ||
        item?.content?.text ||
        "";

      if (contentText && WHATSAPP_TOKEN && PHONE_NUMBER_ID) {
        await axios.post(
          `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`,
          {
            messaging_product: "whatsapp",
            to: from,
            type: "text",
            text: { body: contentText }
          },
          {
            headers: {
              Authorization: `Bearer ${WHATSAPP_TOKEN}`,
              "Content-Type": "application/json"
            }
          }
        );
      }
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error("Webhook error:", err?.message || err);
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
