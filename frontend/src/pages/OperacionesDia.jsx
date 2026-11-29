import { useEffect, useState, useMemo, useRef } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import MainLayout from "../layouts/MainLayout";
import CalendarStrip, { ResumenDiaCards, BadgePago } from "../components/CalendarStrip";
import api from "../services/api";
import { formatoGs, hoyISO, labelPago } from "../utils/format";

const TABS = [
  { id: "registros", label: "Registros del día" },
  { id: "menu", label: "Menú" },
  { id: "resumen", label: "Resumen" },
];

export default function OperacionesDia() {
  const { fecha: fechaParam } = useParams();
  const navigate = useNavigate();
  const fecha = fechaParam || hoyISO();

  const [tab, setTab] = useState("registros");
  const [datos, setDatos] = useState(null);
  const [clientes, setClientes] = useState([]);
  const [productos, setProductos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const [clienteId, setClienteId] = useState("");
  const [formaPago, setFormaPago] = useState("EFECTIVO");
  const [estadoPago, setEstadoPago] = useState("PAGADO");
  const [items, setItems] = useState([]);
  const [montoLibre, setMontoLibre] = useState({ descripcion: "", precio: "" });

  // Modo edición
  const [pedidoEditando, setPedidoEditando] = useState(null);

  // Caja registradora: entrada rápida por número
  const [numeroInput, setNumeroInput] = useState("");
  const [avisoNumero, setAvisoNumero] = useState("");
  const numeroRef = useRef(null);

  const [menuLibre, setMenuLibre] = useState({ nombre: "", precio: "" });

  useEffect(() => {
    cargarTodo();
  }, [fecha]);

  async function cargarTodo() {
    setLoading(true);
    setError("");
    try {
      const [diaRes, clientesRes, productosRes] = await Promise.all([
        api.get(`/dia/${fecha}`),
        api.get("/clientes"),
        api.get("/productos"),
      ]);
      setDatos(diaRes.data);
      setClientes(clientesRes.data || []);
      setProductos(productosRes.data || []);
    } catch (e) {
      console.error(e);
      if (e.response?.status === 404) {
        setError(
          "El backend está desactualizado. Reiniciá el servidor backend (npm run dev en la carpeta backend)."
        );
      } else if (e.request) {
        setError(
          "No se pudo conectar con el backend. Verificá que esté corriendo en http://localhost:3000"
        );
      } else {
        setError("Error al cargar los datos del día.");
      }
    } finally {
      setLoading(false);
    }
  }

  const menuProductos = datos?.menu?.productos || [];
  const pedidos = datos?.pedidos || [];

  const totalPedido = useMemo(
    () => items.reduce((s, i) => s + i.cantidad * i.precioUnitario, 0),
    [items]
  );

  function toggleItem(producto) {
    setItems((prev) => {
      const existe = prev.find((i) => i.productoId === producto.id);
      if (existe) {
        return prev.filter((i) => i.productoId !== producto.id);
      }
      return [
        ...prev,
        {
          productoId: producto.id,
          descripcion: producto.nombre,
          cantidad: 1,
          precioUnitario: producto.precio,
        },
      ];
    });
  }

  // Agrega o suma cantidad (modo caja registradora)
  function agregarItem(producto) {
    setItems((prev) => {
      const existe = prev.find((i) => i.productoId === producto.id);
      if (existe) {
        return prev.map((i) =>
          i.productoId === producto.id ? { ...i, cantidad: i.cantidad + 1 } : i
        );
      }
      return [
        ...prev,
        {
          productoId: producto.id,
          descripcion: producto.nombre,
          cantidad: 1,
          precioUnitario: producto.precio,
        },
      ];
    });
  }

  // Mapa número → producto (solo platos del menú del día)
  const productosPorNumero = useMemo(() => {
    const mapa = {};
    for (const { producto } of menuProductos) {
      if (producto.numero != null) mapa[producto.numero] = producto;
    }
    return mapa;
  }, [menuProductos]);

  function ingresarNumero(e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const n = Number(numeroInput);
    if (!n) return;
    const producto = productosPorNumero[n];
    if (producto) {
      agregarItem(producto);
      setAvisoNumero(`✓ ${producto.nombre}`);
    } else {
      setAvisoNumero(`N° ${n} no está en el menú`);
    }
    setNumeroInput("");
    setTimeout(() => setAvisoNumero(""), 2000);
    numeroRef.current?.focus();
  }

  function actualizarCantidad(productoId, cantidad) {
    setItems((prev) =>
      prev.map((i) =>
        i.productoId === productoId
          ? { ...i, cantidad: Math.max(1, Number(cantidad) || 1) }
          : i
      )
    );
  }

  function agregarMontoLibre() {
    if (!montoLibre.precio) return;
    setItems((prev) => [
      ...prev,
      {
        descripcion: montoLibre.descripcion || "Monto libre",
        cantidad: 1,
        precioUnitario: Number(montoLibre.precio),
      },
    ]);
    setMontoLibre({ descripcion: "", precio: "" });
  }

  async function guardarRegistro(e) {
    e.preventDefault();
    if (!clienteId || items.length === 0) return;

    setGuardando(true);
    try {
      await api.post("/pedidos", {
        clienteId,
        fecha,
        detalles: items,
        estadoPago: formaPago === "PENDIENTE" ? "PENDIENTE" : "PAGADO",
        formaPago: formaPago === "PENDIENTE" ? undefined : formaPago,
      });
      setClienteId("");
      setItems([]);
      setFormaPago("EFECTIVO");
      await cargarTodo();
    } catch (e) {
      alert(e.response?.data?.error || "Error al guardar");
    } finally {
      setGuardando(false);
    }
  }

  async function eliminarPedido(id) {
    if (!confirm("⚠️ ATENCIÓN: Esto eliminará el registro y TODOS sus datos asociados (pagos, detalles, movimientos de cuenta). ¿Estás seguro de que quieres continuar?")) return;
    await api.delete(`/pedidos/${id}`);
    await cargarTodo();
  }

  async function editarPedido(pedido) {
    try {
      // Obtener el pedido completo del backend para asegurar que tenga los detalles
      // Fix: forzar redeploy de Vercel
      const res = await api.get(`/pedidos/${pedido.id}`);
      const pedidoCompleto = res.data;

      console.log("Pedido completo del backend:", pedidoCompleto);
      console.log("Estado pago:", pedidoCompleto.estadoPago);
      console.log("Detalles:", pedidoCompleto.detalles);

      setPedidoEditando(pedidoCompleto);
      setClienteId(pedidoCompleto.clienteId);
      setFormaPago(pedidoCompleto.pago?.forma || "EFECTIVO");
      setEstadoPago(pedidoCompleto.estadoPago || "PAGADO");
      const nuevosItems = pedidoCompleto.detalles.map((d) => ({
        productoId: d.productoId,
        descripcion: d.descripcion,
        cantidad: d.cantidad,
        precioUnitario: d.precioUnitario,
      }));
      console.log("Items a cargar:", nuevosItems);
      setItems(nuevosItems);
    } catch (error) {
      console.error("Error al cargar pedido para editar:", error);
      alert("Error al cargar el pedido para editar");
    }
  }

  function cancelarEdicion() {
    setPedidoEditando(null);
    setClienteId("");
    setFormaPago("EFECTIVO");
    setEstadoPago("PAGADO");
    setItems([]);
  }

  async function guardarRegistro(e) {
    e.preventDefault();
    if (!clienteId || items.length === 0) return;

    setGuardando(true);
    try {
      if (pedidoEditando) {
        // Actualizar pedido existente
        await api.put(`/pedidos/${pedidoEditando.id}`, {
          clienteId,
          formaPago,
          estadoPago,
          detalles: items,
        });
      } else {
        // Crear nuevo pedido
        await api.post("/pedidos", {
          clienteId,
          fecha,
          detalles: items,
          estadoPago: formaPago === "PENDIENTE" ? "PENDIENTE" : "PAGADO",
          formaPago: formaPago === "PENDIENTE" ? undefined : formaPago,
        });
      }
      setClienteId("");
      setItems([]);
      setFormaPago("EFECTIVO");
      setEstadoPago("PAGADO");
      setPedidoEditando(null);
      await cargarTodo();
    } catch (e) {
      alert(e.response?.data?.error || "Error al guardar");
    } finally {
      setGuardando(false);
    }
  }

  async function copiarMenuFijo() {
    await api.post("/menu/copiar", { fecha });
    cargarTodo();
  }

  async function agregarAlMenu(productoId) {
    await api.post("/menu/agregar", { productoId, fecha });
    cargarTodo();
  }

  async function quitarDelMenu(id) {
    await api.delete(`/menu/producto/${id}`);
    cargarTodo();
  }

  async function agregarMontoAlMenu(e) {
    e.preventDefault();
    if (!menuLibre.precio) return;
    await api.post("/menu/monto-libre", {
      fecha,
      nombre: menuLibre.nombre || "Monto libre",
      precio: Number(menuLibre.precio),
    });
    setMenuLibre({ nombre: "", precio: "" });
    cargarTodo();
  }

  const productosDisponibles = productos.filter(
    (p) => p.activo && !menuProductos.some((m) => m.producto.id === p.id)
  );

  if (loading) {
    return (
      <MainLayout>
        <div className="flex items-center justify-center h-64 text-slate-500">
          Cargando operaciones...
        </div>
      </MainLayout>
    );
  }

  if (error) {
    return (
      <MainLayout>
        <div className="fc-card p-8 max-w-lg mx-auto mt-12 text-center">
          <p className="text-red-600 font-semibold mb-2">No se pudo cargar la aplicación</p>
          <p className="text-slate-600 text-sm mb-6">{error}</p>
          <div className="text-left text-sm bg-slate-50 rounded-lg p-4 space-y-2 text-slate-700">
            <p className="font-semibold">Pasos para solucionarlo:</p>
            <p>1. Abrí una terminal en la carpeta <code className="bg-white px-1 rounded">backend</code> y ejecutá: <code className="bg-white px-1 rounded">npm run dev</code></p>
            <p>2. Abrí otra terminal en la carpeta <code className="bg-white px-1 rounded">frontend</code> y ejecutá: <code className="bg-white px-1 rounded">npm run dev</code></p>
            <p>3. Recargá esta página</p>
          </div>
          <button onClick={cargarTodo} className="fc-btn fc-btn-primary mt-6">
            Reintentar
          </button>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Operaciones del día</h1>
            <p className="text-slate-500 mt-1">
              Registros, menú y cobros organizados por fecha
            </p>
          </div>
          <Link 
            to="/sebastian"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 bg-gradient-to-r from-gray-800 to-gray-900 text-white px-4 py-2 rounded-lg hover:from-gray-700 hover:to-gray-800 transition-all font-serif border border-gray-700 shadow-lg"
          >
            <span className="text-xl">🎩</span>
            <span>Sebastian</span>
          </Link>
        </div>

        <CalendarStrip
          fecha={fecha}
          onChange={(f) => navigate(f === hoyISO() ? "/" : `/dia/${f}`)}
        />

        <ResumenDiaCards resumen={datos?.resumen} />

        <div className="flex gap-2 border-b border-slate-200 pb-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-sm font-semibold rounded-t-lg transition ${
                tab === t.id
                  ? "bg-white text-blue-600 border border-b-white border-slate-200 -mb-px"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "registros" && (
          <div className="grid lg:grid-cols-5 gap-6">
            <div className="lg:col-span-2 fc-card p-5">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-slate-900">
                  {pedidoEditando ? "Editar registro" : "Nuevo registro"}
                </h3>
                {pedidoEditando && (
                  <button
                    type="button"
                    onClick={cancelarEdicion}
                    className="text-sm text-slate-500 hover:text-slate-700"
                  >
                    Cancelar
                  </button>
                )}
              </div>
              <form onSubmit={guardarRegistro} className="space-y-4">
                <div>
                  <label className="fc-label">Cliente</label>
                  <select
                    className="fc-input"
                    value={clienteId}
                    onChange={(e) => setClienteId(e.target.value)}
                    required
                  >
                    <option value="">Seleccionar cliente...</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="fc-label">Estado de pago</label>
                  <div className="flex gap-2">
                    {[
                      { v: "PAGADO", l: "Pagado" },
                      { v: "PENDIENTE", l: "Pendiente" },
                    ].map((op) => (
                      <button
                        key={op.v}
                        type="button"
                        onClick={() => setEstadoPago(op.v)}
                        className={`py-2 px-3 rounded-lg text-sm font-medium border transition ${
                          estadoPago === op.v
                            ? op.v === "PAGADO"
                              ? "bg-emerald-100 border-emerald-400 text-emerald-800"
                              : "bg-amber-100 border-amber-400 text-amber-800"
                            : "bg-white border-slate-200 text-slate-600"
                        }`}
                      >
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="fc-label">Caja rápida — número del plato</label>
                  {menuProductos.length === 0 ? (
                    <p className="text-sm text-slate-500 py-2">
                      Cargá el menú en la pestaña Menú primero.
                    </p>
                  ) : (
                    <>
                      <input
                        ref={numeroRef}
                        type="number"
                        min="1"
                        inputMode="numeric"
                        className="fc-input text-center text-2xl font-bold h-14"
                        placeholder="N°"
                        value={numeroInput}
                        onChange={(e) => setNumeroInput(e.target.value)}
                        onKeyDown={ingresarNumero}
                      />
                      <p className={`text-xs mt-1 h-4 ${avisoNumero.startsWith("✓") ? "text-green-600" : "text-red-500"}`}>
                        {avisoNumero || "Escribí el número y presioná Enter"}
                      </p>

                      {/* Botonera numerada del menú */}
                      <div className="grid grid-cols-3 gap-2 mt-2">
                        {menuProductos
                          .filter(({ producto }) => producto.numero != null)
                          .sort((a, b) => a.producto.numero - b.producto.numero)
                          .map(({ producto }) => {
                            const sel = items.find((i) => i.productoId === producto.id);
                            return (
                              <button
                                key={producto.id}
                                type="button"
                                onClick={() => agregarItem(producto)}
                                className={`relative p-3 rounded-xl border-2 text-left transition ${
                                  sel
                                    ? "border-blue-400 bg-blue-50"
                                    : "border-slate-200 bg-white hover:border-slate-300"
                                }`}
                              >
                                <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-900 text-white font-bold text-sm">
                                  {producto.numero}
                                </span>
                                <p className="text-xs font-medium mt-1 leading-tight">
                                  {producto.nombre}
                                </p>
                                <p className="text-xs text-slate-500">
                                  Gs. {formatoGs(producto.precio)}
                                </p>
                                {sel && (
                                  <span className="absolute top-1 right-1 bg-blue-600 text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                                    {sel.cantidad}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                      </div>

                      {/* Platos sin número asignado */}
                      {menuProductos.some(({ producto }) => producto.numero == null) && (
                        <div className="mt-3 space-y-1">
                          <p className="text-xs text-slate-400 uppercase font-semibold">Sin número</p>
                          {menuProductos
                            .filter(({ producto }) => producto.numero == null)
                            .map(({ producto }) => {
                              const sel = items.find((i) => i.productoId === producto.id);
                              return (
                                <div
                                  key={producto.id}
                                  className={`flex items-center justify-between p-2 rounded-lg border ${
                                    sel ? "border-blue-300 bg-blue-50" : "border-slate-200"
                                  }`}
                                >
                                  <label className="flex items-center gap-2 flex-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={!!sel}
                                      onChange={() => toggleItem(producto)}
                                    />
                                    <span className="text-sm font-medium">{producto.nombre}</span>
                                    <span className="text-xs text-slate-500">
                                      Gs. {formatoGs(producto.precio)}
                                    </span>
                                  </label>
                                  {sel && (
                                    <input
                                      type="number"
                                      min="1"
                                      value={sel.cantidad}
                                      onChange={(e) =>
                                        actualizarCantidad(producto.id, e.target.value)
                                      }
                                      className="fc-input w-16 text-center"
                                    />
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Items seleccionados */}
                {items.length > 0 && (
                  <div className="border-t pt-3">
                    <label className="fc-label">Items seleccionados</label>
                    <div className="space-y-2 mt-2">
                      {items.map((item, idx) => (
                        <div key={idx} className="flex items-center gap-2 p-2 bg-slate-50 rounded-lg">
                          <span className="flex-1 text-sm">
                            {item.descripcion} (x{item.cantidad})
                          </span>
                          <input
                            type="number"
                            min="1"
                            value={item.cantidad}
                            onChange={(e) => {
                              const nuevaCantidad = Math.max(1, Number(e.target.value) || 1);
                              setItems((prev) =>
                                prev.map((i, iidx) =>
                                  iidx === idx ? { ...i, cantidad: nuevaCantidad } : i
                                )
                              );
                            }}
                            className="fc-input w-16 text-center text-sm"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) => prev.filter((_, iidx) => iidx !== idx))
                            }
                            className="text-red-500 hover:text-red-700 text-sm"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="border-t pt-3">
                  <label className="fc-label">Monto sin nombre</label>
                  <div className="flex gap-2">
                    <input
                      className="fc-input"
                      placeholder="Descripción (opcional)"
                      value={montoLibre.descripcion}
                      onChange={(e) =>
                        setMontoLibre({ ...montoLibre, descripcion: e.target.value })
                      }
                    />
                    <input
                      className="fc-input w-28"
                      type="number"
                      placeholder="Gs."
                      value={montoLibre.precio}
                      onChange={(e) =>
                        setMontoLibre({ ...montoLibre, precio: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      onClick={agregarMontoLibre}
                      className="fc-btn fc-btn-secondary shrink-0"
                    >
                      +
                    </button>
                  </div>
                  {items.filter((i) => !i.productoId).map((i, idx) => (
                    <div key={idx} className="text-sm text-slate-600 mt-2 flex justify-between">
                      <span>{i.descripcion}</span>
                      <span>Gs. {formatoGs(i.precioUnitario)}</span>
                    </div>
                  ))}
                </div>

                <div>
                  <label className="fc-label">Forma de pago</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { v: "EFECTIVO", l: "Efectivo" },
                      { v: "TRANSFERENCIA", l: "Transferencia" },
                      { v: "PENDIENTE", l: "Fiado" },
                    ].map((op) => (
                      <button
                        key={op.v}
                        type="button"
                        onClick={() => setFormaPago(op.v)}
                        className={`py-2 px-3 rounded-lg text-sm font-medium border transition ${
                          formaPago === op.v
                            ? op.v === "PENDIENTE"
                              ? "bg-amber-100 border-amber-400 text-amber-800"
                              : op.v === "TRANSFERENCIA"
                              ? "bg-blue-100 border-blue-400 text-blue-800"
                              : "bg-emerald-100 border-emerald-400 text-emerald-800"
                            : "bg-white border-slate-200 text-slate-600"
                        }`}
                      >
                        {op.l}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  <span className="font-bold text-lg">
                    Total: Gs. {formatoGs(totalPedido)}
                  </span>
                  <button
                    type="submit"
                    disabled={guardando || !clienteId || items.length === 0}
                    className="fc-btn fc-btn-primary disabled:opacity-50"
                  >
                    {guardando ? "Guardando..." : "Registrar"}
                  </button>
                </div>
              </form>
            </div>

            <div className="lg:col-span-3 fc-card overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center">
                <h3 className="font-bold text-slate-900">
                  Registros ({pedidos.length})
                </h3>
              </div>
              {pedidos.length === 0 ? (
                <p className="p-8 text-center text-slate-500">
                  No hay registros para este día
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {pedidos.map((p) => (
                    <div key={p.id} className="px-5 py-4 hover:bg-slate-50">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {p.cliente?.nombre}
                          </p>
                          <p className="text-sm text-slate-500 mt-0.5">
                            {p.detalles
                              ?.map(
                                (d) =>
                                  `${d.cantidad}x ${d.producto?.nombre || d.descripcion}`
                              )
                              .join(" · ") || "—"}
                          </p>
                          <div className="mt-2">
                            <BadgePago pedido={p} />
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-bold text-slate-900">
                            Gs. {formatoGs(p.total)}
                          </p>
                          <div className="flex gap-3 mt-2 justify-end">
                            <button
                              onClick={() => editarPedido(p)}
                              className="text-xs text-blue-500 hover:underline"
                            >
                              Editar
                            </button>
                            <button
                              onClick={() => eliminarPedido(p.id)}
                              className="text-xs text-red-500 hover:underline"
                            >
                              Eliminar
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "menu" && (
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="fc-card p-5">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold">Menú del día</h3>
                <button onClick={copiarMenuFijo} className="fc-btn fc-btn-primary text-sm">
                  Cargar platos fijos
                </button>
              </div>

              {menuProductos.length === 0 ? (
                <p className="text-slate-500 text-sm">
                  Sin menú cargado. Usá &quot;Cargar platos fijos&quot; o agregá platos del día.
                </p>
              ) : (
                <div className="space-y-2">
                  {menuProductos.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between p-3 rounded-lg bg-slate-50"
                    >
                      <div>
                        <p className="font-medium">{item.producto.nombre}</p>
                        <p className="text-sm text-slate-500">
                          Gs. {formatoGs(item.producto.precio)}
                          {item.producto.esFijo && (
                            <span className="ml-2 fc-badge fc-badge-gray">Fijo</span>
                          )}
                          {item.producto.esLibre && (
                            <span className="ml-2 fc-badge fc-badge-blue">Libre</span>
                          )}
                        </p>
                      </div>
                      <button
                        onClick={() => quitarDelMenu(item.id)}
                        className="text-red-500 text-sm hover:underline"
                      >
                        Quitar
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={agregarMontoAlMenu} className="mt-6 pt-4 border-t space-y-3">
                <p className="font-semibold text-sm">Agregar monto sin nombre al menú</p>
                <div className="flex gap-2">
                  <input
                    className="fc-input"
                    placeholder="Nombre (ej: Extra)"
                    value={menuLibre.nombre}
                    onChange={(e) => setMenuLibre({ ...menuLibre, nombre: e.target.value })}
                  />
                  <input
                    className="fc-input w-32"
                    type="number"
                    placeholder="Precio Gs."
                    value={menuLibre.precio}
                    onChange={(e) => setMenuLibre({ ...menuLibre, precio: e.target.value })}
                  />
                  <button type="submit" className="fc-btn fc-btn-secondary">
                    Agregar
                  </button>
                </div>
              </form>
            </div>

            <div className="fc-card p-5">
              <h3 className="font-bold mb-4">Platos del día (2-3 especiales)</h3>
              <p className="text-sm text-slate-500 mb-4">
                Agregá los platos que cambian cada día. Los fijos se cargan con el botón anterior.
              </p>
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {productosDisponibles.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between p-3 rounded-lg border border-slate-200"
                  >
                    <div>
                      <p className="font-medium text-sm">{p.nombre}</p>
                      <p className="text-xs text-slate-500">Gs. {formatoGs(p.precio)}</p>
                    </div>
                    <button
                      onClick={() => agregarAlMenu(p.id)}
                      className="fc-btn fc-btn-primary text-xs py-1.5 px-3"
                    >
                      + Menú
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "resumen" && (
          <div className="fc-card p-6">
            <h3 className="font-bold mb-6">Resumen de cobros del día</h3>
            <div className="grid md:grid-cols-2 gap-8">
              <div>
                <h4 className="text-sm font-semibold text-slate-500 uppercase mb-3">
                  Por forma de pago
                </h4>
                <div className="space-y-3">
                  <div className="flex justify-between p-3 bg-emerald-50 rounded-lg">
                    <span>Efectivo</span>
                    <span className="font-bold text-emerald-700">
                      Gs. {formatoGs(datos?.resumen?.efectivo)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3 bg-blue-50 rounded-lg">
                    <span>Transferencia</span>
                    <span className="font-bold text-blue-700">
                      Gs. {formatoGs(datos?.resumen?.transferencia)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3 bg-amber-50 rounded-lg">
                    <span>Fiado (no pagaron)</span>
                    <span className="font-bold text-amber-700">
                      Gs. {formatoGs(datos?.resumen?.fiado)}
                    </span>
                  </div>
                </div>
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-500 uppercase mb-3">
                  Detalle por cliente
                </h4>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {pedidos.map((p) => (
                    <div key={p.id} className="flex justify-between text-sm py-2 border-b border-slate-100">
                      <span>{p.cliente?.nombre}</span>
                      <span className="flex items-center gap-2">
                        <span className="text-slate-500">{labelPago(p)}</span>
                        <span className="font-semibold">Gs. {formatoGs(p.total)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </MainLayout>
  );
}
