import prisma from "../prisma.js";
import { parseFechaDia, fechaDiaExacta } from "../utils/fechas.js";

function calcularTotal(detalles, totalDirecto) {
  if (detalles?.length) {
    return detalles.reduce(
      (sum, d) => sum + Number(d.cantidad) * Number(d.precioUnitario),
      0
    );
  }
  return Number(totalDirecto || 0);
}

export async function crearPedido(req, res) {
  try {
    const {
      clienteId,
      total,
      estadoPago,
      formaPago,
      fecha,
      detalles,
      observacion,
    } = req.body;

    if (!clienteId) {
      return res.status(400).json({ error: "Cliente requerido" });
    }

    const totalPedido = calcularTotal(detalles, total);
    if (totalPedido <= 0) {
      return res.status(400).json({ error: "El total debe ser mayor a 0" });
    }

    const fechaPedido = fecha ? fechaDiaExacta(fecha) : new Date();

    const pedido = await prisma.pedido.create({
      data: {
        total: totalPedido,
        clienteId: Number(clienteId),
        negocioId: req.negocioId || 1,
        estado: "ENTREGADO",
        estadoPago: estadoPago || "PAGADO",
        fecha: fechaPedido,
        pago:
          estadoPago === "PAGADO"
            ? {
                create: {
                  monto: totalPedido,
                  forma: formaPago || "EFECTIVO",
                },
              }
            : undefined,
        detalles: detalles?.length
          ? {
              create: detalles.map((d) => ({
                productoId: d.productoId ? Number(d.productoId) : null,
                descripcion: d.descripcion || null,
                cantidad: Number(d.cantidad) || 1,
                precioUnitario: Number(d.precioUnitario),
                subtotal:
                  Number(d.cantidad || 1) * Number(d.precioUnitario),
              })),
            }
          : {
              create: [
                {
                  descripcion: observacion || "Pedido",
                  cantidad: 1,
                  precioUnitario: totalPedido,
                  subtotal: totalPedido,
                },
              ],
            },
      },
      include: {
        cliente: true,
        pago: true,
        detalles: { include: { producto: true } },
      },
    });

    if (estadoPago === "PENDIENTE") {
      await prisma.movimientoCuenta.create({
        data: {
          clienteId: Number(clienteId),
          negocioId: req.negocioId || 1,
          tipo: "CARGO",
          concepto: `Pedido #${pedido.id}${observacion ? ` - ${observacion}` : ""}`,
          monto: totalPedido,
          fecha: fechaPedido,
        },
      });

      await prisma.cliente.update({
        where: { id: Number(clienteId) },
        data: { saldo: { increment: totalPedido } },
      });
    }

    res.status(201).json(pedido);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al crear el pedido" });
  }
}

export async function listarPedidos(req, res) {
  try {
    const { fecha } = req.query;
    const where = { negocioId: req.negocioId || 1 };

    if (fecha) {
      const { inicio, fin } = parseFechaDia(fecha);
      where.fecha = { gte: inicio, lt: fin };
    }

    const pedidos = await prisma.pedido.findMany({
      where,
      include: {
        cliente: true,
        pago: true,
        detalles: { include: { producto: true } },
      },
      orderBy: { fecha: "desc" },
    });

    res.json(pedidos);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al listar pedidos" });
  }
}

export async function obtenerPedido(req, res) {
  try {
    const { id } = req.params;
    console.log("Obteniendo pedido ID:", id);
    const pedido = await prisma.pedido.findFirst({
      where: { id: Number(id), negocioId: req.negocioId || 1 },
      include: {
        cliente: true,
        pago: true,
        detalles: { include: { producto: true } },
      },
    });

    console.log("Pedido encontrado:", pedido);
    console.log("Cantidad de detalles:", pedido?.detalles?.length);

    if (!pedido) {
      return res.status(404).json({ error: "Pedido no encontrado" });
    }

    res.json(pedido);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al obtener pedido" });
  }
}

export async function actualizarPedido(req, res) {
  try {
    const { id } = req.params;
    const { clienteId, formaPago, estadoPago, detalles } = req.body;

    const pedido = await prisma.pedido.findFirst({
      where: { id: Number(id), negocioId: req.negocioId || 1 },
      include: { pago: true, detalles: true },
    });

    if (!pedido) {
      return res.status(404).json({ error: "Pedido no encontrado" });
    }

    const totalPedido = calcularTotal(detalles, null);
    if (totalPedido <= 0) {
      return res.status(400).json({ error: "El total debe ser mayor a 0" });
    }

    // Si cambia el estado de pago, ajustar movimientos de cuenta
    if (pedido.estadoPago !== estadoPago) {
      if (pedido.estadoPago === "PENDIENTE" && estadoPago === "PAGADO") {
        // Cancelar deuda
        await prisma.movimientoCuenta.deleteMany({
          where: {
            clienteId: pedido.clienteId,
            concepto: { contains: `#${pedido.id}` },
            tipo: "CARGO",
          },
        });
        await prisma.cliente.update({
          where: { id: pedido.clienteId },
          data: { saldo: { decrement: pedido.total } },
        });
      } else if (pedido.estadoPago === "PAGADO" && estadoPago === "PENDIENTE") {
        // Crear deuda
        await prisma.movimientoCuenta.create({
          data: {
            clienteId: pedido.clienteId,
            negocioId: req.negocioId || 1,
            tipo: "CARGO",
            concepto: `Pedido #${pedido.id}`,
            monto: totalPedido,
            fecha: pedido.fecha,
          },
        });
        await prisma.cliente.update({
          where: { id: pedido.clienteId },
          data: { saldo: { increment: totalPedido } },
        });
      }
    }

    // Actualizar detalles: eliminar los viejos y crear los nuevos
    await prisma.pedidoDetalle.deleteMany({
      where: { pedidoId: Number(id) },
    });

    const pedidoActualizado = await prisma.pedido.update({
      where: { id: Number(id) },
      data: {
        clienteId: Number(clienteId),
        total: totalPedido,
        estadoPago: estadoPago || pedido.estadoPago,
        pago: formaPago
          ? pedido.pago
            ? {
                update: {
                  forma: formaPago,
                  monto: totalPedido,
                },
              }
            : {
                create: {
                  forma: formaPago,
                  monto: totalPedido,
                },
              }
          : undefined,
        detalles: {
          create: detalles.map((d) => ({
            productoId: d.productoId ? Number(d.productoId) : null,
            descripcion: d.descripcion || null,
            cantidad: Number(d.cantidad) || 1,
            precioUnitario: Number(d.precioUnitario),
            subtotal: Number(d.cantidad || 1) * Number(d.precioUnitario),
          })),
        },
      },
      include: {
        cliente: true,
        pago: true,
        detalles: { include: { producto: true } },
      },
    });

    res.json(pedidoActualizado);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al actualizar pedido" });
  }
}

export async function eliminarPedido(req, res) {
  try {
    const { id } = req.params;
    const pedido = await prisma.pedido.findFirst({
      where: { id: Number(id), negocioId: req.negocioId || 1 },
      include: { pago: true },
    });

    if (!pedido) {
      return res.status(404).json({ error: "Pedido no encontrado" });
    }

    if (pedido.estadoPago === "PENDIENTE") {
      await prisma.movimientoCuenta.deleteMany({
        where: {
          clienteId: pedido.clienteId,
          concepto: { contains: `#${pedido.id}` },
          tipo: "CARGO",
        },
      });

      await prisma.cliente.update({
        where: { id: pedido.clienteId },
        data: { saldo: { decrement: pedido.total } },
      });
    }

    await prisma.pedido.delete({ where: { id: Number(id) } });
    res.json({ mensaje: "Pedido eliminado" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error al eliminar pedido" });
  }
}
