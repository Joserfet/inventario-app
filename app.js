const codeReader = new ZXing.BrowserMultiFormatReader();
let scanning = false;
let lastCode = "";
let lastScanTime = 0;
const COOLDOWN_MS = 1500; // Bloqueo anti-doble lectura (1.5 seg)

// Datos de prueba iniciales (luego vendrán de tu Excel)
let items = [
    { codigo: "7501000000011", info: "Calcetín blanco diseño A", seccion: "CABALLERO", base: 10, fisico: 0, nuevo: false },
    { codigo: "7501000000028", info: "Calcetín blanco diseño B", seccion: "CABALLERO", base: 6, fisico: 0, nuevo: false },
    { codigo: "7501000000035", info: "Calcetín blanco diseño C", seccion: "CABALLERO", base: 4, fisico: 0, nuevo: false },
    { codigo: "7501000000042", info: "Calcetín dama rosa", seccion: "DAMA", base: 8, fisico: 0, nuevo: false }
];

const videoEl = document.getElementById("video");
const estadoEl = document.getElementById("estado");
const tablaBody = document.getElementById("tablaBody");
const seccionSelect = document.getElementById("seccionSelect");
const btnToggleCam = document.getElementById("btnToggleCam");
const manualCodeInput = document.getElementById("manualCode");
const btnAddManual = document.getElementById("btnAddManual");

function beep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = 980;
        osc.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.08);
    } catch (_) { }
}

function registrarEscaneo(rawCode) {
    const codigo = (rawCode || "").trim();
    if (!codigo) return;

    const ahora = Date.now();
    if (codigo === lastCode && ahora - lastScanTime < COOLDOWN_MS) {
        return; // Evita contar el mismo código pegado por accidente
    }
    lastCode = codigo;
    lastScanTime = ahora;

    const seccionActiva = seccionSelect.value;
    let item = items.find(
        (x) => x.codigo === codigo && (seccionActiva === "TODAS" || x.seccion === seccionActiva)
    );

    // Si no está en la sección actual, buscar si existe en otra sección
    if (!item) {
        item = items.find((x) => x.codigo === codigo);
    }

    if (item) {
        item.fisico += 1;
        estadoEl.innerHTML = `<span class="ok">+1</span> en <b>${item.codigo}</b> (${item.info}) -> Físico: <b>${item.fisico}</b>`;
    } else {
        // Código nuevo / no catalogado: se agrega al vuelo sin pedir info extra
        const seccionNueva = seccionActiva === "TODAS" ? "GENERAL" : seccionActiva;
        item = {
            codigo,
            info: "Agregado en conteo",
            seccion: seccionNueva,
            base: 0,
            fisico: 1,
            nuevo: true
        };
        items.unshift(item);
        estadoEl.innerHTML = `<span class="nuevo">NUEVO +1</span> código <b>${codigo}</b> agregado a ${seccionNueva}`;
    }

    if (navigator.vibrate) navigator.vibrate(70);
    beep();
    renderTabla();
}

function renderTabla() {
    const seccionActiva = seccionSelect.value;
    const filtrados =
        seccionActiva === "TODAS" ? items : items.filter((x) => x.seccion === seccionActiva);

    tablaBody.innerHTML = filtrados
        .map((x) => {
            const dif = x.fisico - x.base;
            const difClass = x.nuevo ? "nuevo" : dif === 0 ? "ok" : "dif";
            const difTexto = x.nuevo ? "NUEVO" : (dif > 0 ? `+${dif}` : `${dif}`);
            return `
        <tr>
          <td>${x.codigo}</td>
          <td class="${x.nuevo ? "nuevo" : ""}">${x.info}</td>
          <td>${x.base}</td>
          <td><b>${x.fisico}</b></td>
          <td class="${difClass}">${difTexto}</td>
        </tr>
      `;
        })
        .join("");
}

btnToggleCam.addEventListener("click", async () => {
    if (!scanning) {
        try {
            scanning = true;
            btnToggleCam.textContent = "Detener cámara";
            estadoEl.textContent = "Abriendo cámara trasera...";

            const constraints = {
                video: {
                    facingMode: { ideal: "environment" }
                }
            };

            await codeReader.decodeFromConstraints(constraints, videoEl, (result, err) => {
                if (result) {
                    registrarEscaneo(result.getText());
                }
            });

            estadoEl.textContent = "Apunta la cámara al código de barras...";
        } catch (e) {
            scanning = false;
            btnToggleCam.textContent = "Iniciar cámara";
            estadoEl.textContent = "Error al abrir cámara: " + e.message;
        }
    } else {
        codeReader.reset();
        scanning = false;
        btnToggleCam.textContent = "Iniciar cámara";
        estadoEl.textContent = "Cámara detenida.";
    }
});

btnAddManual.addEventListener("click", () => {
    registrarEscaneo(manualCodeInput.value);
    manualCodeInput.value = "";
    manualCodeInput.focus();
});

seccionSelect.addEventListener("change", renderTabla);

renderTabla();