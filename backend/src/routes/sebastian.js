import { Router } from "express";
import {
  procesarMensaje,
  listarPropuestas,
  aprobarPropuesta,
  rechazarPropuesta,
  webhookWhatsApp,
  verificarWebhook,
  diagnosticar,
  listarMensajesWhatsApp,
} from "../controllers/sebastianController.js";
import { authMiddleware } from "../middleware/auth.js";
import { sebastianRateLimiter } from "../middleware/rateLimiter.js";
import { verificarLimite } from "../middleware/limites.js";

const router = Router();

// Diagnosticar configuración (sin auth para debugging)
router.get("/diagnosticar", diagnosticar);

// Webhook de WhatsApp (sin auth para Twilio)
router.post("/webhook", webhookWhatsApp);
router.get("/webhook", verificarWebhook);

// Procesar mensaje de WhatsApp (sin auth para webhook de Twilio)
router.post("/mensaje", sebastianRateLimiter, verificarLimite("sebastian"), procesarMensaje);

// Listar propuestas (requiere auth)
router.get("/propuestas", authMiddleware, listarPropuestas);

// Aprobar propuesta (requiere auth)
router.post("/propuestas/:id/aprobar", authMiddleware, aprobarPropuesta);

// Rechazar propuesta (requiere auth)
router.post("/propuestas/:id/rechazar", authMiddleware, rechazarPropuesta);

// Listar mensajes de WhatsApp (requiere auth)
router.get("/mensajes", authMiddleware, listarMensajesWhatsApp);

export default router;
