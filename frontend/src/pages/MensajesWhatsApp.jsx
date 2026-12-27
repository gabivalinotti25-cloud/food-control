import { useEffect, useState } from "react";
import MainLayout from "../layouts/MainLayout";
import api from "../services/api";

export default function MensajesWhatsApp() {
  const [mensajes, setMensajes] = useState([]);
  const [filtroCliente, setFiltroCliente] = useState("");
  const [filtroTelefono, setFiltroTelefono] = useState("");

  useEffect(() => {
    cargarMensajes();
  }, []);

  async function cargarMensajes() {
    try {
      const params = {};
      if (filtroCliente) params.clienteId = filtroCliente;
      if (filtroTelefono) params.telefono = filtroTelefono;

      const { data } = await api.get("/sebastian/mensajes", { params });
      setMensajes(data);
    } catch (error) {
      console.error("Error al cargar mensajes:", error);
    }
  }

  useEffect(() => {
    cargarMensajes();
  }, [filtroCliente, filtroTelefono]);

  // Agrupar mensajes por cliente
  const mensajesPorCliente = mensajes.reduce((acc, msg) => {
    const clienteNombre = msg.cliente?.nombre || "Sin cliente";
    const clienteTelefono = msg.cliente?.telefono || msg.telefono;
    const clave = `${clienteNombre}|${clienteTelefono}`;

    if (!acc[clave]) {
      acc[clave] = {
        nombre: clienteNombre,
        telefono: clienteTelefono,
        mensajes: [],
      };
    }
    acc[clave].mensajes.push(msg);
    return acc;
  }, {});

  return (
    <MainLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Historial de WhatsApp</h1>
          <p className="text-slate-500 mt-1">
            Mensajes recibidos por WhatsApp, organizados por cliente
          </p>
        </div>

        <div className="fc-card p-5">
          <div className="flex gap-4">
            <div className="flex-1">
              <label className="fc-label">Filtrar por cliente</label>
              <input
                type="text"
                value={filtroCliente}
                onChange={(e) => setFiltroCliente(e.target.value)}
                placeholder="ID del cliente"
                className="fc-input"
              />
            </div>
            <div className="flex-1">
              <label className="fc-label">Filtrar por teléfono</label>
              <input
                type="text"
                value={filtroTelefono}
                onChange={(e) => setFiltroTelefono(e.target.value)}
                placeholder="Número de teléfono"
                className="fc-input"
              />
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {Object.values(mensajesPorCliente).map((grupo) => (
            <div key={`${grupo.nombre}|${grupo.telefono}`} className="fc-card p-5">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h3 className="font-bold text-slate-900">{grupo.nombre}</h3>
                  <p className="text-sm text-slate-500">{grupo.telefono}</p>
                </div>
                <span className="text-sm text-slate-500">
                  {grupo.mensajes.length} mensaje{grupo.mensajes.length !== 1 ? "s" : ""}
                </span>
              </div>

              <div className="space-y-2">
                {grupo.mensajes.map((msg) => (
                  <div
                    key={msg.id}
                    className="p-3 bg-slate-50 rounded-lg border border-slate-200"
                  >
                    <div className="flex justify-between items-start mb-1">
                      <span className="text-xs text-slate-500">
                        {new Date(msg.createdAt).toLocaleString("es-ES", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <span className="text-xs px-2 py-1 bg-blue-100 text-blue-800 rounded">
                        {msg.origen}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700">{msg.mensaje}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {Object.keys(mensajesPorCliente).length === 0 && (
            <div className="fc-card p-8 text-center">
              <p className="text-slate-500">No hay mensajes para mostrar</p>
            </div>
          )}
        </div>
      </div>
    </MainLayout>
  );
}
