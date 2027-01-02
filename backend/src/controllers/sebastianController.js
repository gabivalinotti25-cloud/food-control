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

const ACCIONES_EJECUTABLES_CHAT = new Set([
  "crear_cliente",
  "editar_cliente",
  "crear_producto",
  "crear_productos",
  "editar_producto",
  "crear_pedido",
  "editar_pedido",
  "venta_anonima",
  "registrar_pago",
  "consultar_clientes",
  "consultar_productos",
  "consultar_deudas",
]);

function esIdentificadorInterno(valor) {
  if (!valor) return false;
  const texto = String(valor).trim().toLowerCase();
  if (
    texto === "status@broadcast" ||
    /@(lid|newsletter|broadcast|g\.us)\b/i.test(texto)
  ) {
    return true;
  }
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

function parsearJsonSeguro(texto) {
  if (!texto) return null;
  if (typeof texto === "object") return texto;

  const limpio = String(texto).trim();
  try {
    return JSON.parse(limpio);
  } catch (_) {
    // Intenta extraer el primer bloque JSON válido si viene acompañado de texto
    const sinBloques = limpio.replace(/```json|```/gi, "").trim();
    const match = sinBloques.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch (_) {
      return null;
    }
  }
}

function formatearResultadoEjecucion(accion, resultado, fallbackDescripcion) {
  if (!resultado) return fallbackDescripcion || "Acción procesada.";
  if (resultado.tipo === "ignorado") {
    return `No se ejecutó la acción (${resultado.motivo || "ignorado"}).`;
  }
  switch (accion) {
    case "crear_cliente":
      return `Listo, registré al cliente ${resultado.nombre} (ID #${resultado.id}).`;
    case "editar_cliente":
      return `Listo, actualicé al cliente ${resultado.nombre} (ID #${resultado.id}).`;
    case "crear_producto":
      return `Listo, creé el producto ${resultado.nombre} (ID #${resultado.id}).`;
    case "crear_productos":
      return `Listo, creé ${resultado.cantidad} producto(s) en el sistema.`;
    case "editar_producto":
      return `Listo, actualicé el producto ${resultado.nombre} (ID #${resultado.id}).`;
    case "crear_pedido":
      return `Listo, creé el pedido #${resultado.id} para ${resultado.cliente} por Gs. ${resultado.total}.`;
    case "editar_pedido":
      return `Listo, actualicé el pedido #${resultado.id}.`;
    case "venta_anonima":
      return `Listo, registré la venta #${resultado.id} por Gs. ${resultado.monto}.`;
    case "registrar_pago":
      return `Listo, registré el pago de ${resultado.cliente} (movimiento #${resultado.id}).`;
    case "consultar_clientes":
      return `Encontré ${resultado.cantidad} cliente(s): ${resultado.clientes.map((c) => `${c.nombre} (${c.telefono})`).join(", ") || "ninguno"}.`;
    case "consultar_productos":
      return `Encontré ${resultado.cantidad} producto(s): ${resultado.productos.map((p) => `${p.nombre} (Gs. ${p.precio})`).join(", ") || "ninguno"}.`;
    case "consultar_deudas":
      return `${resultado.cliente} tiene un saldo/deuda de Gs. ${resultado.deuda}.`;
    default:
      return fallbackDescripcion || "Acción ejecutada correctamente.";
  }
}

async function ejecutarAccionPorNombre(accion, datos = {}, negocioId = 1) {
  switch (accion) {
    case "crear_cliente":
      return ejecutarCrearCliente(datos, negocioId);
    case "editar_cliente":
      return ejecutarEditarCliente(datos, negocioId);
    case "eliminar_cliente":
      return ejecutarEliminarCliente(datos, negocioId);
    case "crear_producto":
      return ejecutarCrearProducto(datos, negocioId);
    case "crear_productos":
      return ejecutarCrearProductos(datos, negocioId);
    case "editar_producto":
      return ejecutarEditarProducto(datos, negocioId);
    case "eliminar_producto":
      return ejecutarEliminarProducto(datos, negocioId);
    case "crear_pedido":
      return ejecutarCrearPedido(datos, negocioId);
    case "editar_pedido":
      return ejecutarEditarPedido(datos, negocioId);
    case "cancelar_pedido":
      return ejecutarCancelarPedido(datos, negocioId);
    case "venta_anonima":
      return ejecutarVentaAnonima(datos, negocioId);
    case "registrar_pago":
      return ejecutarRegistrarPago(datos, negocioId);
    case "consultar_clientes":
      return ejecutarConsultarClientes(datos, negocioId);
    case "consultar_productos":
      return ejecutarConsultarProductos(datos, negocioId);
    case "consultar_deudas":
      return ejecutarConsultarDeudas(datos, negocioId);
    default:
      return { tipo: "no_ejecutado", razon: "Accion no soportada para auto-aprobacion" };
  }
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
    const { mensaje, origen, remitenteRaw, nombreContacto, modoChat } = req.body;
    const origenEsInterno =
      esIdentificadorInterno(origen) || esIdentificadorInterno(remitenteRaw);
    const origenHistorial = normalizarOrigenHistorial(origen);

    console.log(
      `🤖 Sebastian procesando mensaje: "${mensaje}" desde ${origen} (${nombreContacto || "Sin nombre"}) ${modoChat ? "[MODO CHAT]" : ""} ${origenEsInterno ? "[INTERNO]" : ""}`
    );

    const negocioId = req.negocioId || 1;
    let clienteExistente = null;

    // Solo buscar o crear clientes si NO es modoChat y NO es identificador interno/autorizado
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

    // Guardar mensaje de WhatsApp en el historial específico de WhatsApp (sin vincular cliente si es interno)
    if (origenHistorial === "WHATSAPP") {
      try {
        await prisma.mensajeWhatsApp.create({
          data: {
            telefono: origen || remitenteRaw || "DESCONOCIDO",
            mensaje,
            origen: "WHATSAPP",
            clienteId: origenEsInterno ? null : clienteExistente?.id || null,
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

        // Siempre pedimos JSON estructurado para poder ejecutar acciones también en modoChat
        const openaiPromise = openaiClient.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "system", content: contextoCliente },
            {
              role: "system",
              content: modoChat
                ? "Estás en modo CHAT con el administrador. Si el usuario pide crear/editar/consultar clientes, productos, pedidos o pagos, devuelve la acción correspondiente en JSON válido con confianza >= 0.85 y en 'descripcion' redacta una respuesta amigable. Si es saludo o charla, usa accion 'chat'."
                : "Estás en modo ACCIÓN. Genera propuestas estructuradas en JSON para ejecutar acciones en el sistema.",
            },
            { role: "user", content: mensaje },
          ],
          response_format: { type: "json_object" },
          temperature: 0.3,
        });

        const openaiResponse = await Promise.race([openaiPromise, timeoutPromise]);
        response = { message: { content: openaiResponse.choices[0].message.content } };
        console.log("✅ OpenAI respondió:", response.message.content.substring(0, 100));
      } catch (error) {
        console.error("❌ Error con OpenAI, intentando Ollama:", error.message);
        try {
          response = await useOllama(mensaje);
        } catch (ollamaError) {
          throw new Error(`OpenAI falló (${error.message}) y Ollama también falló (${ollamaError.message})`);
        }
      }
    } else {
      console.log("🔄 Usando Ollama local...");
      try {
        response = await useOllama(mensaje);
      } catch (error) {
        throw new Error(`Ollama local no disponible: ${error.message}`);
      }
    }

    let resultado = parsearJsonSeguro(response.message.content);
    if (!resultado) {
      resultado = {
        accion: modoChat ? "chat" : "no_entendido",
        descripcion: response.message.content || "No pude procesar el mensaje correctamente",
        datos: {},
        confianza: modoChat ? 1 : 0,
      };
    }

    if (typeof resultado.confianza !== "number" || isNaN(resultado.confianza)) {
      resultado.confianza = 0;
    }

    console.log("📊 Resultado:", resultado);

    if (clienteExistente && resultado.accion === "crear_pedido" && resultado.datos) {
      resultado.datos.clienteId = clienteExistente.id;
      resultado.datos.clienteNombre = clienteExistente.nombre;
    }

    // Si es modoChat y es una charla/saludo sin acción ejecutable, responder directo
    if (modoChat && (!ACCIONES_EJECUTABLES_CHAT.has(resultado.accion) || resultado.confianza < 0.85)) {
      const textoRespuesta = resultado.descripcion || response.message.content || "¡Hola! ¿En qué te ayudo?";
      try {
        await prisma.historialConversacion.create({
          data: {
            origen: origenHistorial,
            mensajeUsuario: mensaje,
            respuestaIA: textoRespuesta,
            accionPropuesta: resultado.accion || "chat",
            datosPropuesta: resultado.datos || {},
            confianza: resultado.confianza || 1,
            aprobado: true,
            negocioId,
          },
        });
      } catch (error) {
        console.warn("⚠️ No se pudo guardar chat en historialConversacion:", error.message);
      }

      console.log("💬 Modo chat: devolviendo respuesta de texto");
      return res.json({
        accion: resultado.accion || "chat",
        descripcion: textoRespuesta,
        modoChat: true,
      });
    }

    let propuesta = null;
    try {
      propuesta = await prisma.propuestaSebastian.create({
        data: {
          mensajeOriginal: mensaje,
          origen: origenHistorial,
          accion: resultado.accion,
          descripcion: resultado.descripcion,
          datos: resultado.datos || {},
          confianza: resultado.confianza,
          estado: "PENDIENTE",
          negocioId,
        },
      });
    } catch (error) {
      console.warn("⚠️ No se pudo guardar propuesta:", error.message);
    }

    const accionesCriticas = ["eliminar_cliente", "eliminar_producto", "cancelar_pedido"];
    const esAccionCritica = accionesCriticas.includes(resultado.accion);
    const confianzaAlta = resultado.confianza >= 0.85;
    let autoAprobadaOk = false;
    let resultadoEjecucion = null;
    let errorEjecucion = null;

    if (confianzaAlta && !esAccionCritica && resultado.accion !== "no_entendido" && resultado.accion !== "chat") {
      console.log(`✅ Auto-aprobando propuesta (confianza: ${resultado.confianza})`);

      try {
        resultadoEjecucion = await ejecutarAccionPorNombre(resultado.accion, resultado.datos || {}, negocioId);

        if (propuesta) {
          await prisma.propuestaSebastian.update({
            where: { id: propuesta.id },
            data: {
              estado: resultadoEjecucion?.tipo === "ignorado" ? "RECHAZADA" : "APROBADA",
              datosEjecutados: resultado.datos || {},
              resultado: resultadoEjecucion,
              ejecutadaAt: new Date(),
              autoAprobada: resultadoEjecucion?.tipo !== "ignorado",
            },
          });
        }
        autoAprobadaOk = resultadoEjecucion?.tipo !== "ignorado";
        console.log("✅ Acción ejecutada automáticamente:", resultadoEjecucion);

        try {
          await notificar({
            tipo: "SEBASTIAN_AUTO_EJECUTADO",
            titulo: "Sebastian ejecutó acción automáticamente",
            mensaje: `${resultado.descripcion} (confianza: ${resultado.confianza})`,
            datos: { propuestaId: propuesta?.id, resultado: resultadoEjecucion },
          });
        } catch (error) {
          console.warn("⚠️ No se pudo enviar notificación:", error.message);
        }
      } catch (error) {
        errorEjecucion = error.message;
        console.error("❌ Error en auto-ejecución:", error);
        if (propuesta) {
          await prisma.propuestaSebastian.update({
            where: { id: propuesta.id },
            data: {
              estado: "PENDIENTE",
              errorAutoEjecucion: error.message,
            },
          });
        }
      }
    }

    const respuestaFinal = errorEjecucion
      ? `No pude completar "${resultado.descripcion}" en el sistema: ${errorEjecucion}`
      : autoAprobadaOk
        ? formatearResultadoEjecucion(resultado.accion, resultadoEjecucion, resultado.descripcion)
        : resultado.descripcion;

    // Guardar SIEMPRE en historialConversacion (auto-aprobada o pendiente)
    try {
      await prisma.historialConversacion.create({
        data: {
          origen: origenHistorial,
          mensajeUsuario: mensaje,
          respuestaIA: respuestaFinal,
          accionPropuesta: resultado.accion,
          datosPropuesta: resultado.datos || {},
          confianza: resultado.confianza,
          aprobado: autoAprobadaOk ? true : null,
          negocioId,
        },
      });
    } catch (error) {
      console.warn("⚠️ No se pudo guardar en historial:", error.message);
    }

    if (!autoAprobadaOk) {
      try {
        await notificar({
          tipo: "NUEVA_PROPUESTA_SEBASTIAN",
          titulo: "Nueva propuesta de Sebastian",
          mensaje: resultado.descripcion,
          datos: { propuestaId: propuesta?.id },
        });
      } catch (error) {
        console.warn("⚠️ No se pudo enviar notificación:", error.message);
      }
    }

    if (modoChat) {
      return res.json({
        accion: resultado.accion,
        ejecutada: autoAprobadaOk,
        resultado: resultadoEjecucion,
        descripcion: respuestaFinal,
        modoChat: true,
      });
    }

    res.json({
      ...resultado,
      ejecutada: autoAprobadaOk,
      resultado: resultadoEjecucion,
      descripcion: respuestaFinal,
    });
  } catch (error) {
    console.error("❌ Error en Sebastian:", error);
    res.status(500).json({ error: error.message || "Error al procesar mensaje con Sebastian" });
  }
}

async function useOllama(mensaje) {
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error("Timeout: Ollama no respondió en 60 segundos")), 60000);
  });

  const ollamaPromise = ollama.chat({
    model: "tinyllama",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: mensaje },
    ],
    format: "json",
    stream: false,
  });

  const response = await Promise.race([ollamaPromise, timeoutPromise]);
  console.log("✅ Ollama respondió:", response.message.content.substring(0, 100));
  return response;
}

// Webhook para recibir mensajes de WhatsApp
export async function webhookWhatsApp(req, res) {
  try {
    const { Body, From } = req.body;

    if (esIdentificadorInterno(From)) {
      console.log(`🛑 Ignorando webhook WhatsApp interno: ${From}`);
      return res.status(200).send("OK");
    }

    console.log(`📱 Mensaje WhatsApp recibido de ${From}: "${Body}"`);

    let response;
    if (openaiClient) {
      console.log("🔄 Usando OpenAI para WhatsApp...");
      try {
        const openaiResponse = await openaiClient.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: Body },
          ],
          response_format: { type: "json_object" },
          temperature: 0.3,
        });
        response = { message: { content: openaiResponse.choices[0].message.content } };
      } catch (error) {
        console.error("❌ Error con OpenAI, intentando Ollama:", error.message);
        response = await useOllama(Body);
      }
    } else {
      response = await useOllama(Body);
    }

    let resultado = parsearJsonSeguro(response.message.content);
    if (!resultado) {
      resultado = {
        accion: "no_entendido",
        descripcion: "No pude procesar tu mensaje. Por favor sé más específico.",
        datos: {},
        confianza: 0,
      };
    }

    const propuesta = await prisma.propuestaSebastian.create({
      data: {
        mensajeOriginal: Body,
        origen: From,
        accion: resultado.accion,
        descripcion: resultado.descripcion,
        datos: resultado.datos || {},
        confianza: resultado.confianza || 0,
        estado: "PENDIENTE",
        respuestaIA: response.message.content,
        negocioId: req.negocioId || 1,
      },
    });

    console.log(`✅ Propuesta WhatsApp creada ID: ${propuesta.id}`);

    await notificar(
      "SEBASTIAN_PROPUESTA",
      "🎩 Nueva propuesta de Sebastian",
      `Sebastian ha creado una propuesta: ${resultado.descripcion}`,
      "/sebastian",
      { propuestaId: propuesta.id, accion: resultado.accion }
    );

    res.status(200).send("OK");
  } catch (error) {
    console.error("❌ Error en webhook WhatsApp:", error);
    res.status(500).send("Error");
  }
}

// Webhook para verificar Twilio
export async function verificarWebhook(req, res) {
  res.status(200).send("Webhook verificado");
}

export async function listarPropuestas(req, res) {
  try {
    const propuestas = await prisma.propuestaSebastian.findMany({
      where: { negocioId: req.negocioId || 1 },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json(propuestas);
  } catch (error) {
    console.error("Error al listar propuestas:", error);
    if (error.code === "P2025" || error.message.includes("does not exist")) {
      console.warn("⚠️ Tabla PropuestaSebastian no existe, devolviendo array vacío");
      return res.json([]);
    }
    res.status(500).json({ error: "Error al listar propuestas", details: error.message });
  }
}

export async function aprobarPropuesta(req, res) {
  try {
    const { id } = req.params;
    const { corregirDatos } = req.body;

    const propuesta = await prisma.propuestaSebastian.findFirst({
      where: { id: Number(id), negocioId: req.negocioId || 1 },
    });

    if (!propuesta) {
      return res.status(404).json({ error: "Propuesta no encontrada" });
    }

    if (propuesta.estado !== "PENDIENTE") {
      return res.status(400).json({ error: "Propuesta ya procesada" });
    }

    const negocioId = req.negocioId || 1;
    const datos = corregirDatos || propuesta.datos || {};

    let resultado;
    if (propuesta.accion === "consulta_general") {
      resultado = { tipo: "consulta_general", respuesta: "Consulta procesada - ver resultado en datos", datos };
    } else if (propuesta.accion === "no_entendido") {
      resultado = { tipo: "no_entendido", razon: datos.razon };
    } else {
      resultado = await ejecutarAccionPorNombre(propuesta.accion, datos, negocioId);
      if (resultado?.tipo === "no_ejecutado") {
        return res.status(400).json({ error: `Acción no soportada: ${propuesta.accion}` });
      }
    }

    await prisma.propuestaSebastian.update({
      where: { id: Number(id) },
      data: {
        estado: resultado?.tipo === "ignorado" ? "RECHAZADA" : "APROBADA",
        datosEjecutados: datos,
        resultado,
        ejecutadaAt: new Date(),
      },
    });

    try {
      await prisma.historialConversacion.updateMany({
        where: {
          accionPropuesta: propuesta.accion,
          aprobado: null,
        },
        data: {
          aprobado: resultado?.tipo !== "ignorado",
        },
      });
    } catch (error) {
      console.warn("⚠️ No se pudo actualizar historial:", error.message);
    }

    res.json({
      mensaje: "Propuesta ejecutada exitosamente",
      resultado,
    });
  } catch (error) {
    console.error("❌ Error al aprobar propuesta:", error);
    res.status(500).json({ error: "Error al ejecutar propuesta" });
  }
}

export async function rechazarPropuesta(req, res) {
  try {
    const { id } = req.params;
    const { motivo } = req.body;

    const propuesta = await prisma.propuestaSebastian.findFirst({
      where: { id: Number(id), negocioId: req.negocioId || 1 },
    });

    await prisma.propuestaSebastian.update({
      where: { id: Number(id) },
      data: {
        estado: "RECHAZADA",
        motivoRechazo: motivo,
      },
    });

    if (propuesta) {
      try {
        await prisma.historialConversacion.updateMany({
          where: {
            accionPropuesta: propuesta.accion,
            aprobado: null,
          },
          data: {
            aprobado: false,
          },
        });
      } catch (error) {
        console.warn("⚠️ No se pudo actualizar historial:", error.message);
      }
    }

    res.json({ mensaje: "Propuesta rechazada" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al rechazar propuesta" });
  }
}

// Funciones auxiliares para ejecutar acciones
async function ejecutarCrearCliente(datos = {}, negocioId = 1) {
  const telefonoCrudo = datos.telefono || datos.contacto || "";
  if (esIdentificadorInterno(telefonoCrudo)) {
    console.warn("🛑 Bloqueado crear_cliente con identificador interno:", telefonoCrudo);
    return { tipo: "ignorado", motivo: "identificador_interno", telefono: telefonoCrudo };
  }

  const telefonoNormalizado = telefonoCrudo || "SIN TELEFONO";
  const cliente = await prisma.cliente.create({
    data: {
      nombre: datos.nombre,
      telefono: telefonoNormalizado,
      direccion: datos.direccion,
      observacion: datos.observacion,
      negocioId,
    },
  });
  return { tipo: "cliente", id: cliente.id, nombre: cliente.nombre };
}

async function ejecutarEditarCliente(datos, negocioId = 1) {
  const cliente = await prisma.cliente.update({
    where: { id: Number(datos.id), negocioId },
    data: { [datos.campo]: datos.valor },
  });
  return { tipo: "cliente_editado", id: cliente.id, nombre: cliente.nombre };
}

async function ejecutarEliminarCliente(datos, negocioId = 1) {
  const id = Number(datos.id);

  await prisma.movimientoCuenta.deleteMany({ where: { clienteId: id, negocioId } });
  await prisma.pago.deleteMany({ where: { pedido: { clienteId: id, negocioId } } });
  await prisma.pedidoDetalle.deleteMany({ where: { pedido: { clienteId: id, negocioId } } });
  await prisma.pedido.deleteMany({ where: { clienteId: id, negocioId } });
  await prisma.cliente.delete({ where: { id } });

  return { tipo: "cliente_eliminado", id };
}

async function ejecutarCrearProducto(datos, negocioId = 1) {
  const producto = await prisma.producto.create({
    data: {
      nombre: datos.nombre,
      precio: Number(datos.precio),
      esFijo: datos.esFijo || false,
      esLibre: datos.esLibre || false,
      esEspecial: datos.esEspecial || false,
      activo: true,
      negocioId,
    },
  });
  return { tipo: "producto", id: producto.id, nombre: producto.nombre };
}

async function ejecutarCrearProductos(datos, negocioId = 1) {
  const productos = datos.productos || [];
  const resultados = [];

  for (const prod of productos) {
    try {
      const producto = await prisma.producto.create({
        data: {
          nombre: prod.nombre,
          precio: Number(String(prod.precio).replace(/\./g, "")),
          esFijo: prod.esFijo || false,
          esLibre: prod.esLibre || false,
          esEspecial: prod.esEspecial || false,
          activo: true,
          negocioId,
        },
      });
      resultados.push({ id: producto.id, nombre: producto.nombre, precio: producto.precio });
    } catch (error) {
      console.error(`Error creando producto ${prod.nombre}:`, error.message);
      resultados.push({ error: prod.nombre, mensaje: error.message });
    }
  }

  return {
    tipo: "productos_creados",
    cantidad: resultados.filter((r) => !r.error).length,
    productos: resultados,
  };
}

async function ejecutarEditarProducto(datos, negocioId = 1) {
  const producto = await prisma.producto.update({
    where: { id: Number(datos.id), negocioId },
    data: { [datos.campo]: datos.valor },
  });
  return { tipo: "producto_editado", id: producto.id, nombre: producto.nombre };
}

async function ejecutarEliminarProducto(datos) {
  const id = Number(datos.id);

  await prisma.menuPlantillaDetalle.deleteMany({ where: { productoId: id } });
  await prisma.menuDiarioDetalle.deleteMany({ where: { productoId: id } });
  await prisma.pedidoDetalle.deleteMany({ where: { productoId: id } });
  await prisma.producto.delete({ where: { id } });

  return { tipo: "producto_eliminado", id };
}

async function ejecutarCrearPedido(datos, negocioId = 1) {
  const cliente = await prisma.cliente.findFirst({
    where: { nombre: { contains: datos.clienteNombre, mode: "insensitive" }, negocioId },
  });

  if (!cliente) {
    throw new Error(`Cliente no encontrado: ${datos.clienteNombre}`);
  }

  const total = datos.productos.reduce((sum, p) => sum + (p.precio || 0) * p.cantidad, 0);

  const pedido = await prisma.pedido.create({
    data: {
      clienteId: cliente.id,
      negocioId,
      total,
      estado: "PENDIENTE",
      estadoPago: "PENDIENTE",
      fecha: new Date(),
      pago: datos.formaPago
        ? {
            create: { monto: total, forma: datos.formaPago },
          }
        : undefined,
      detalles: {
        create: datos.productos.map((p) => ({
          productoId: p.productoId,
          cantidad: p.cantidad,
          precioUnitario: p.precio || 0,
        })),
      },
    },
  });

  return { tipo: "pedido", id: pedido.id, cliente: cliente.nombre, total };
}

async function ejecutarEditarPedido(datos, negocioId = 1) {
  const pedido = await prisma.pedido.update({
    where: { id: Number(datos.id), negocioId },
    data: { [datos.campo]: datos.valor },
  });
  return { tipo: "pedido_editado", id: pedido.id };
}

async function ejecutarCancelarPedido(datos, negocioId = 1) {
  await prisma.pedido.update({
    where: { id: Number(datos.id), negocioId },
    data: { estado: "CANCELADO" },
  });
  return { tipo: "pedido_cancelado", id: datos.id };
}

async function ejecutarVentaAnonima(datos, negocioId = 1) {
  const venta = await prisma.ventaAnonima.create({
    data: {
      monto: Number(datos.monto),
      formaPago: datos.formaPago,
      descripcion: datos.descripcion,
      fecha: new Date(),
      negocioId,
    },
  });
  return { tipo: "venta_anonima", id: venta.id, monto: venta.monto };
}

async function ejecutarRegistrarPago(datos, negocioId = 1) {
  const cliente = await prisma.cliente.findFirst({
    where: { nombre: { contains: datos.clienteNombre, mode: "insensitive" }, negocioId },
  });

  if (!cliente) {
    throw new Error(`Cliente no encontrado: ${datos.clienteNombre}`);
  }

  const movimiento = await prisma.movimientoCuenta.create({
    data: {
      clienteId: cliente.id,
      negocioId,
      tipo: "ABONO",
      concepto: "Pago registrado por Sebastian",
      monto: Number(datos.monto),
      formaPago: datos.formaPago,
      fecha: new Date(),
    },
  });

  await prisma.cliente.update({
    where: { id: cliente.id },
    data: { saldo: { decrement: Number(datos.monto) } },
  });

  return { tipo: "pago_registrado", id: movimiento.id, cliente: cliente.nombre };
}

async function ejecutarConsultarClientes(datos, negocioId = 1) {
  const clientes = await prisma.cliente.findMany({
    where: datos.filtro
      ? { nombre: { contains: datos.filtro, mode: "insensitive" }, negocioId }
      : { negocioId },
    orderBy: datos.orden || { nombre: "asc" },
    take: 20,
  });
  return {
    tipo: "consulta_clientes",
    cantidad: clientes.length,
    clientes: clientes.map((c) => ({ id: c.id, nombre: c.nombre, telefono: c.telefono })),
  };
}

async function ejecutarConsultarProductos(datos, negocioId = 1) {
  const productos = await prisma.producto.findMany({
    where: datos.filtro
      ? { nombre: { contains: datos.filtro, mode: "insensitive" }, activo: true, negocioId }
      : { activo: true, negocioId },
    orderBy: datos.orden || { nombre: "asc" },
    take: 20,
  });
  return {
    tipo: "consulta_productos",
    cantidad: productos.length,
    productos: productos.map((p) => ({ id: p.id, nombre: p.nombre, precio: p.precio })),
  };
}

async function ejecutarConsultarDeudas(datos, negocioId = 1) {
  const cliente = await prisma.cliente.findFirst({
    where: { nombre: { contains: datos.clienteNombre, mode: "insensitive" }, negocioId },
  });

  if (!cliente) {
    throw new Error(`Cliente no encontrado: ${datos.clienteNombre}`);
  }

  return { tipo: "consulta_deuda", cliente: cliente.nombre, deuda: cliente.saldo };
}

export async function listarMensajesWhatsApp(req, res) {
  try {
    const { clienteId, telefono } = req.query;
    const negocioId = req.negocioId || 1;

    const where = { negocioId };

    if (clienteId) {
      where.clienteId = Number(clienteId);
    } else if (telefono) {
      where.telefono = telefono;
    }

    const mensajes = await prisma.mensajeWhatsApp.findMany({
      where,
      include: {
        cliente: {
          select: {
            id: true,
            nombre: true,
            telefono: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    res.json(mensajes);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al listar mensajes de WhatsApp" });
  }
}
