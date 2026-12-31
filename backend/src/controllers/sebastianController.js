import dotenv from "dotenv";
dotenv.config();
import prisma from "../prisma.js";
import ollama from "ollama";
import OpenAI from "openai";
import twilio from "twilio";
import { notificar } from "./notificacionesController.js";

// Configuración de Twilio (solo si están configuradas las credenciales válidas)
let twilioClient = null;
if (
  process.env.TWILIO_ACCOUNT_SID &&
  process.env.TWILIO_AUTH_TOKEN &&
  !process.env.TWILIO_ACCOUNT_SID.includes("tu_") &&
  !process.env.TWILIO_AUTH_TOKEN.includes("tu_")
) {
  try {
    twilioClient = twilio(
      process.env.TWILIO_ACCOUNT_SID,
      process.env.TWILIO_AUTH_TOKEN
    );
    console.log("✅ Twilio inicializado correctamente");
  } catch (error) {
    console.warn("⚠️ No se pudo inicializar Twilio:", error.message);
  }
} else {
  console.log("ℹ️ Twilio no configurado (credenciales no válidas o no proporcionadas)");
}

// Configuración de OpenAI (para producción)
let openaiClient = null;
console.log("🔍 Verificando OPENAI_API_KEY:", process.env.OPENAI_API_KEY ? "Presente" : "Ausente");
if (process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.includes("tu_")) {
  try {
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    console.log("✅ OpenAI inicializado correctamente");
  } catch (error) {
    console.warn("⚠️ No se pudo inicializar OpenAI:", error.message);
  }
} else {
  console.log("ℹ️ OpenAI no configurado (usando Ollama local)");
}

// Identificadores internos/autorizados que NUNCA deben registrarse como clientes
const IDENTIFICADORES_INTERNOS = new Set([
  "595986539665",
  "8959419236453",
  "8959419236453@lid",
]);

function esIdentificadorInterno(valor) {
  if (!valor) return false;
  const texto = String(valor).trim().toLowerCase();
  if (texto.includes("@lid")) return true;
  const limpio = texto.replace(/@.+$/, "").replace(/\D/g, "");
  return (
    IDENTIFICADORES_INTERNOS.has(texto) ||
    IDENTIFICADORES_INTERNOS.has(limpio)
  );
}

function normalizarOrigenHistorial(origen) {
  const texto = String(origen || "").toLowerCase();
  return texto === "web" ? "WEB" : "WHATSAPP";
}

const SYSTEM_PROMPT = `Eres Sebastian, un asistente para un sistema de control de comida. Analiza el mensaje del usuario y responde SOLO en JSON válido.

ACCIONES DISPONIBLES:
- crear_cliente: cuando el usuario quiere registrar un nuevo cliente
- crear_producto: cuando el usuario quiere agregar un nuevo producto
- crear_productos: cuando el usuario quiere agregar MÚLTIPLES productos (lista de productos con precios)
- crear_pedido: cuando el usuario quiere crear un pedido
- registrar_pago: cuando el usuario quiere registrar un pago
- consultar_deudas: cuando el usuario quiere saber cuánto debe alguien
- consultar_clientes: cuando el usuario quiere ver la lista de clientes
- consultar_productos: cuando el usuario quiere ver la lista de productos
- chat: cuando el usuario saluda, pregunta algo general, o hace una conversación casual
- no_entendido: cuando no entiendes la intención

FORMATO DE RESPUESTA (ejemplos):

Para saludos o conversación:
{
  "accion": "chat",
  "descripcion": "Respuesta conversacional al saludo del usuario",
  "datos": {},
  "confianza": 0.95
}

Para crear UN producto:
{
  "accion": "crear_producto",
  "descripcion": "Crear producto Bife a caballo",
  "datos": {"nombre": "Bife a caballo", "precio": 30000, "esFijo": true},
  "confianza": 0.9
}

Para crear MÚLTIPLES productos (lista):
{
  "accion": "crear_productos",
  "descripcion": "Crear 8 productos fijos",
  "datos": {
    "productos": [
      {"nombre": "Bife a caballo", "precio": 30000, "esFijo": true},
      {"nombre": "Bife a la plancha", "precio": 26000, "esFijo": true},
      {"nombre": "Grillé de pollo", "precio": 25000, "esFijo": true}
    ]
  },
  "confianza": 0.9
}

IMPORTANTE:
- Cuando el usuario saluda (hola, buenos días, etc.), usa "chat" con una respuesta amigable
- Cuando el usuario enumera múltiples productos con precios, usa "crear_productos" con un array en "datos.productos"
- Extrae TODOS los productos mencionados en la lista
- Los precios pueden estar con puntos (30.000) o sin ellos (30000) - normaliza a números
- Responde con JSON válido, no con el formato de ejemplo. Usa valores reales basados en el mensaje del usuario.`;

export async function diagnosticar(req, res) {
  res.json({
    openaiConfigured: !!openaiClient,
    openaiApiKeyPresent: !!process.env.OPENAI_API_KEY,
    openaiApiKeyStartsWith: process.env.OPENAI_API_KEY
      ? process.env.OPENAI_API_KEY.substring(0, 10) + "..."
      : "N/A",
    environment: process.env.NODE_ENV || "unknown",
  });
}

export async function procesarMensaje(req, res) {
  try {
    const { mensaje, origen, nombreContacto, modoChat } = req.body;
    const origenEsInterno = esIdentificadorInterno(origen);
    const origenHistorial = normalizarOrigenHistorial(origen);

    console.log(
      `🤖 Sebastian procesando mensaje: "${mensaje}" desde ${origen} (${nombreContacto || "Sin nombre"}) ${modoChat ? "[MODO CHAT]" : ""} ${origenEsInterno ? "[INTERNO]" : ""}`
    );

    const negocioId = req.negocioId || 1;
    let clienteExistente = null;

    // Solo buscar o crear clientes si NO es modoChat y NO es un LID / usuario autorizado
    if (!modoChat && !origenEsInterno && origen && origen !== "web") {
      clienteExistente = await prisma.cliente.findFirst({
        where: { telefono: origen, negocioId },
      });

      if (!clienteExistente && nombreContacto) {
        console.log(`👤 Creando cliente automáticamente: ${nombreContacto} (${origen})`);
        try {
          clienteExistente = await prisma.cliente.create({
            data: {
              nombre: nombreContacto,
              telefono: origen,
              negocioId,
            },
          });
          console.log(`✅ Cliente creado: ID ${clienteExistente.id}, Nombre: ${clienteExistente.nombre}`);
        } catch (error) {
          console.warn("⚠️ No se pudo crear cliente automáticamente:", error.message);
        }
      }
    }

    // Guardar mensaje de WhatsApp en el historial específico de WhatsApp
    if (origenHistorial === "WHATSAPP") {
      try {
        await prisma.mensajeWhatsApp.create({
          data: {
            telefono: origen || "DESCONOCIDO",
            mensaje,
            origen: "WHATSAPP",
            clienteId: clienteExistente?.id || null,
            negocioId,
          },
        });
        console.log("💾 Mensaje guardado en historial de WhatsApp");
      } catch (error) {
        console.warn("⚠️ No se pudo guardar mensaje en historial de WhatsApp:", error.message);
      }
    }

    let response;

    if (openaiClient) {
      console.log("🔄 Usando OpenAI para producción...");
      try {
        const timeoutPromise = new Promise((_, reject) => {
          setTimeout(() => reject(new Error("Timeout: OpenAI no respondió en 30 segundos")), 30000);
        });

        const contextoCliente =
          modoChat || origenEsInterno
            ? "Estás hablando directamente con el administrador autorizado (NO lo registres ni lo busques como cliente)."
            : clienteExistente
              ? `El cliente ya existe en el sistema: Nombre: ${clienteExistente.nombre}, Teléfono: ${clienteExistente.telefono}, ID: ${clienteExistente.id}. Si el mensaje indica crear un pedido, usa este cliente existente.`
              : `No existe un cliente con el teléfono ${origen}. Si el mensaje indica crear un pedido, primero crea el cliente con los datos del mensaje.`;

        const openaiPromise = openaiClient.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "system", content: contextoCliente },
            {
              role: "system",
              content: modoChat
                ? "Estás en modo CHAT. Responde de manera conversacional y amigable. Si el usuario solicita crear pedidos, clientes o productos, genera las propuestas correspondientes pero también explica qué vas a hacer. Devuelve siempre una respuesta de texto clara."
                : "Estás en modo ACCIÓN. Genera propuestas estructuradas en JSON para ejecutar acciones en el sistema.",
            },
            { role: "user", content: mensaje },
          ],
          response_format: modoChat ? { type: "text" } : { type: "json_object" },
          temperature: 0.3,
        });

        const openaiResponse = await Promise.race([openaiPromise, timeoutPromise]);
        response = {
