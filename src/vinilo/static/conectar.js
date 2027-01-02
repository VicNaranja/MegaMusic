// Los ajustes de Live. De momento, conectar el movil: enciende el acceso y ensena el QR.
(() => {
  const dialogo = $("conectar"), cuerpo = $("conectar-cuerpo");
  let estado = null;
  let codigo = null;      // el QR que se esta ensenando
  let porIp = false;
  let fuera = false;      // por Tailscale: vale en casa y fuera
  let error = "";
  let reloj = 0, relojCodigo = 0;

  async function pide(ruta, datos) {
    const r = await fetch(`/api/movil${ruta}`, datos === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "No se ha podido hacer");
    return d;
  }

  const fecha = s => new Date(s * 1000).toLocaleDateString("es", { day: "numeric", month: "long" });

  function pinta() {
    const fallo = error ? `<p class="fallo" role="alert">${escapa(error)}</p>` : "";
    if (!estado) { cuerpo.innerHTML = fallo; return; }
    const lista = estado.dispositivos.length ? `
      <h3 class="tramo">Móviles conectados</h3>
      ${estado.dispositivos.map(d => `
        <div class="movil-dado">
          <span class="texto"><span class="tema">${escapa(d.nombre)}</span>
            <span class="quien">Desde el ${fecha(d.alta)}</span></span>
          <button class="secundario peligro" data-olvida="${escapa(d.id)}">Desconectar</button>
        </div>`).join("")}` : "";
    if (!estado.activo) {
      cuerpo.innerHTML = `
        <p>Escucha MegaMusic en el iPhone por la wifi de casa, con las mismas listas. El Mac tiene que
           estar encendido y con MegaMusic abierta.</p>
        <p class="quien">Solo entran los móviles que escaneen el QR, y solo para escuchar y llevar tus listas:
           no pueden ver ni borrar tus ficheros.</p>
        ${fallo}
        <button class="principal" data-activa="1">Activar</button>${lista}`;
      return;
    }
    cuerpo.innerHTML = `
      ${codigo ? `
        <div class="qr">${codigo.qr}</div>
        <ol>
          <li>${fuera ? "Activa Tailscale en el iPhone y escanea el código con la cámara."
            : "Con el iPhone en la misma wifi, escanea el código con la cámara."}</li>
          <li>Pulsa <b>Conectar</b>.</li>
          <li>En Safari, abre el menú, pulsa <b>Compartir</b> y luego <b>Añadir a pantalla de inicio</b>. Puede estar dentro de <b>Ver más</b>.</li>
        </ol>
        <p class="quien">${fuera
          ? "Sirve en casa y fuera, mientras Tailscale esté activado en los dos. Si ya tenías MegaMusic en el iPhone, borra el icono antiguo."
          : porIp
          ? "Este código usa la dirección numérica del Mac. Si un día cambia, tendrás que conectarlo de nuevo."
          : `¿El iPhone no abre la página? <button class="enlace" data-ip>Prueba con otro código</button>`}</p>
        ${estado.fuera && !fuera ? `<p class="quien">¿Lo quieres también fuera de casa? <button class="enlace" data-fuera>Usa Tailscale</button></p>` : ""}`
      : `<div class="conecta"><button class="principal" data-otro>${estado.dispositivos.length ? "Conectar otro móvil" : "Mostrar el código"}</button>
         ${estado.fuera ? `<button class="secundario" data-fuera>También fuera de casa</button>` : ""}</div>`}
      ${fallo}${lista}
      <p class="apagar"><button class="secundario" data-activa="0">Desactivar el acceso</button></p>`;
  }

  async function haz(tarea) {
    error = "";
    try { await tarea(); } catch (e) { error = e.message; }
    pinta();
  }

  async function nuevoCodigo() {
    codigo = await pide("/codigo", { por_ip: porIp, fuera });
    clearTimeout(relojCodigo);
    relojCodigo = setTimeout(() => { if (dialogo.open && codigo) haz(nuevoCodigo); }, (codigo.segundos - 5) * 1000);
  }

  /* Mientras se ensena el QR, mira si ya ha entrado alguien con el. */
  async function vigila() {
    if (!codigo) return;
    const d = await pide("").catch(() => null);
    if (!d || !codigo || d.dispositivos.length <= estado.dispositivos.length) return;
    estado = d;
    codigo = null;
    pinta();
  }

  $("abrir-ajustes").onclick = () => {
    codigo = null; porIp = fuera = false; estado = null;
    pinta();
    dialogo.showModal();
    clearInterval(reloj);
    reloj = setInterval(vigila, 1500);
    haz(async () => {
      estado = await pide("");
      if (estado.activo && !estado.dispositivos.length) await nuevoCodigo();
    });
  };

  cuerpo.onclick = e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.activa) {
      const activo = b.dataset.activa === "1";
      b.disabled = true;
      haz(async () => {
        codigo = null;
        estado = await pide("/activar", { activo });
        if (activo && !estado.dispositivos.length) await nuevoCodigo();
      });
    } else if ("otro" in b.dataset) { porIp = fuera = false; haz(nuevoCodigo); }
    else if ("fuera" in b.dataset) { fuera = true; haz(nuevoCodigo); }
    else if ("ip" in b.dataset) { porIp = true; haz(nuevoCodigo); }
    else if (b.dataset.olvida) haz(async () => { estado = await pide("/olvidar", { id: b.dataset.olvida }); });
  };

  $("conectar-cierra").onclick = () => dialogo.close();
  dialogo.onclick = e => { if (e.target === dialogo) dialogo.close(); };
  dialogo.onclose = () => { clearInterval(reloj); clearTimeout(relojCodigo); codigo = null; };
})();
