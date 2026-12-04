const STORAGE_KEY = "inventario_pwa_items_v1";
const hints = new Map();
hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [
    ZXing.BarcodeFormat.EAN_13,
    ZXing.BarcodeFormat.EAN_8,
    ZXing.BarcodeFormat.UPC_A,
    ZXing.BarcodeFormat.UPC_E,
    ZXing.BarcodeFormat.CODE_128,
    ZXing.BarcodeFormat.CODE_39
]);

const codeReader = new ZXing.BrowserMultiFormatReader(hints);
let cameraReady = false;
let holdScanning = false;
let lastCode = "";
let lastAnyScanTime = 0;
let lastSameCodeTime = 0;

const SAME_CODE_COOLDOWN_MS = 1400; // Evita doble lectura del mismo código
const ANY_SCAN_COOLDOWN_MS = 400;   // Evita leer un código vecino al mover rápido el teléfono

const defaultItems = [
    { codigo: "113202759661101", info: "77236/CALZADO DE DAMA NAMPA ANNOD NEGRO AMERICANA 6", seccion: "DAMA", base: 1, fisico: 0, nuevo: false },
    { codigo: "7501000000011", info: "CALCETIN CABALLERO BLANCO DISENO A", seccion: "CABALLERO", base: 10, fisico: 0, nuevo: false },
    { codigo: "7501000000028", info: "CALCETIN CABALLERO BLANCO DISENO B", seccion: "CABALLERO", base: 6, fisico: 0, nuevo: false }
];

let items = cargarGuardado() || defaultItems;

const videoEl = document.getElementById("video");
const estadoEl = document.getElementById("estado");
const tablaBody = document.getElementById("tablaBody");
const seccionSelect = document.getElementById("seccionSelect");
const btnToggleCam = document.getElementById("btnToggleCam");
const btnHoldScan = document.getElementById("btnHoldScan");
const manualCodeInput = document.getElementById("manualCode");
const btnAddManual = document.getElementById("btnAddManual");
const fileInput = document.getElementById("fileInput");
const btnExport = document.getElementById("btnExport");
const btnReset = document.getElementById("btnReset");

function guardarLocal() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (_) { }
}

function cargarGuardado() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (_) {
        return null;
    }
}

function beep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = 980;
        osc.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.07);
    } catch (_) { }
}

function detectarSeccion(descripcion) {
    const txt = (descripcion || "").toUpperCase();
    if (txt.includes("CABALLERO")) return "CABALLERO";
    if (txt.includes("NIÑAS") || txt.includes("NINAS")) return "NIÑAS";
    if (txt.includes("NIÑOS") || txt.includes("NINOS")) return "NIÑOS";
    if (txt.includes("DAMA")) return "DAMA";
    if (txt.includes("ACCESORIO")) return "ACCESORIO";
    return "TODAS";
}

function registrarEscaneo(rawCode) {
    const codigo = String(rawCode || "").trim();
    if (!codigo) return;

    const ahora = Date.now();
    if (ahora - lastAnyScanTime < ANY_SCAN_COOLDOWN_MS) return;
    if (codigo === lastCode && ahora - lastSameCodeTime < SAME_CODE_COOLDOWN_MS) return;

    lastAnyScanTime = ahora;
    lastCode = codigo;
    lastSameCodeTime = ahora;

    const seccionActiva = seccionSelect.value;
    let item = items.find(
        (x) => x.codigo === codigo && (seccionActiva === "TODAS" || x.seccion === seccionActiva || x.seccion === "TODAS")
    );
    if (!item) item = items.find((x) => x.codigo === codigo);

    if (item) {
        item.fisico += 1;
        estadoEl.innerHTML = `<span class="ok">+1</span> <b>${item.codigo}</b> (${item.info}) -> Físico: <b>${item.fisico}</b>`;
    } else {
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
        estadoEl.innerHTML = `<span class="nuevo">NUEVO +1</span> <b>${codigo}</b> agregado en ${seccionNueva}`;
    }

    guardarLocal();
    if (navigator.vibrate) navigator.vibrate(65);
    beep();
    renderTabla();
}

function renderTabla() {
    const seccionActiva = seccionSelect.value;
    const filtrados =
        seccionActiva === "TODAS"
            ? items
            : items.filter((x) => x.seccion === seccionActiva || x.seccion === "TODAS" || x.nuevo);

    tablaBody.innerHTML = filtrados
        .map((x) => {
            const dif = x.fisico - x.base;
            const difClass = x.nuevo ? "nuevo" : dif === 0 ? "ok" : "dif";
            const difTexto = x.nuevo ? "NUEVO" : dif > 0 ? `+${dif}` : `${dif}`;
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

function parsearExcel(arrayBuffer) {
    const workbook = XLSX.read(arrayBuffer, { type: "array" });
    const hoja = workbook.Sheets[workbook.SheetNames[0]];
    const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: "" });

    let idxCodigo = -1, idxDesc = -1, idxExist = -1, filaEncabezado = -1;

    for (let i = 0; i < filas.length; i++) {
        const row = filas[i].map((c) => String(c).trim().toLowerCase());
        const cIdx = row.findIndex((c) => c.includes("código") || c.includes("codigo"));
        const dIdx = row.findIndex((c) => c.includes("descripción") || c.includes("descripcion"));
        const eIdx = row.findIndex((c) => c.includes("existencia"));
        if (cIdx !== -1 && eIdx !== -1) {
            filaEncabezado = i;
            idxCodigo = cIdx;
            idxDesc = dIdx;
            idxExist = eIdx;
            break;
        }
    }

    if (filaEncabezado === -1) {
        estadoEl.textContent = "No se encontraron las columnas Código y Existencia en el Excel.";
        return;
    }

    const cargados = [];
    for (let i = filaEncabezado + 1; i < filas.length; i++) {
        const r = filas[i];
        const codigo = String(r[idxCodigo] || "").trim();
        if (!codigo) continue;
        const info = idxDesc !== -1 ? String(r[idxDesc] || "").trim() : "";
        const base = Number(String(r[idxExist] || "0").replace(/,/g, "")) || 0;
        cargados.push({
            codigo,
            info,
            seccion: detectarSeccion(info),
            base,
            fisico: 0,
            nuevo: false
        });
    }

    items = cargados;
    guardarLocal();
    renderTabla();
    estadoEl.textContent = `Excel cargado: ${items.length} artículos listos.`;
}

fileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    parsearExcel(buffer);
});

btnExport.addEventListener("click", () => {
    const salida = items.map((x) => ({
        Codigo: x.codigo,
        Descripcion: x.info,
        Seccion: x.seccion,
        Existencia_Base: x.base,
        Conteo_Fisico: x.fisico,
        Diferencia: x.fisico - x.base,
        Estado: x.nuevo ? "NUEVO_EN_CONTEO" : x.fisico === x.base ? "CUADRA" : "DIFERENCIA"
    }));
    const ws = XLSX.utils.json_to_sheet(salida);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventario");
    XLSX.writeFile(wb, "conteo_inventario.xlsx");
});

btnReset.addEventListener("click", () => {
    items.forEach((x) => { x.fisico = 0; });
    guardarLocal();
    renderTabla();
    estadoEl.textContent = "Conteo físico reiniciado a 0.";
});

btnToggleCam.addEventListener("click", async () => {
    if (!cameraReady) {
        try {
            cameraReady = true;
            btnToggleCam.textContent = "Apagar cámara";
            estadoEl.textContent = "Iniciando cámara trasera...";

            const constraints = {
                audio: false,
                video: {
                    facingMode: { ideal: "environment" },
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    advanced: [{ focusMode: "continuous" }]
                }
            };

            await codeReader.decodeFromConstraints(constraints, videoEl, (result) => {
                if (result && holdScanning) {
                    registrarEscaneo(result.getText());
                }
            });

            estadoEl.textContent = "Cámara lista. Mantén pulsado el botón verde para escanear.";
        } catch (e) {
            cameraReady = false;
            btnToggleCam.textContent = "Preparar cámara";
            estadoEl.textContent = "Error al abrir cámara: " + e.message;
        }
    } else {
        holdScanning = false;
        btnHoldScan.classList.remove("active");
        codeReader.reset();
        cameraReady = false;
        btnToggleCam.textContent = "Preparar cámara";
        estadoEl.textContent = "Cámara apagada.";
    }
});

function startHold(e) {
    e.preventDefault();
    if (!cameraReady) {
        estadoEl.textContent = "Primero pulsa 'Preparar cámara'.";
        return;
    }
    holdScanning = true;
    btnHoldScan.classList.add("active");
    estadoEl.textContent = "Escaneando mientras mantienes pulsado...";
}

function stopHold(e) {
    e.preventDefault();
    holdScanning = false;
    btnHoldScan.classList.remove("active");
    estadoEl.textContent = "Escaneo pausado (suelta para moverte sin leer de más).";
}

btnHoldScan.addEventListener("pointerdown", startHold);
btnHoldScan.addEventListener("pointerup", stopHold);
btnHoldScan.addEventListener("pointerleave", stopHold);
btnHoldScan.addEventListener("pointercancel", stopHold);

btnAddManual.addEventListener("click", () => {
    registrarEscaneo(manualCodeInput.value);
    manualCodeInput.value = "";
    manualCodeInput.focus();
});

seccionSelect.addEventListener("change", renderTabla);

renderTabla();