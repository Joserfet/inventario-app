const STORAGE_KEY = "inventario_pwa_items_v3";
const CATALOG_KEY = "inventario_pwa_catalog_v1";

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
let historialAcciones = [];

const SAME_CODE_COOLDOWN_MS = 1400;
const ANY_SCAN_COOLDOWN_MS = 450;

const defaultItems = [
    { codigo: "113202759661101", info: "77236/CALZADO DE DAMA NAMPA ANNOD NEGRO AMERICANA 6", seccion: "DAMA", base: 1, fisico: 0, nuevo: false, fueraSeccion: false, desdeCatalogo: false },
    { codigo: "211305253191601", info: "216486/TENIS DE CABALLERO GO WALK FELX BLANCO/AZUL AMERICANA 8.5", seccion: "CABALLERO", base: 1, fisico: 0, nuevo: false, fueraSeccion: false, desdeCatalogo: false }
];

let items = cargarJSON(STORAGE_KEY) || defaultItems;
let catalogoRef = cargarJSON(CATALOG_KEY) || []; // [{ codigo, info, seccion }]

const videoEl = document.getElementById("video");
const estadoEl = document.getElementById("estado");
const tablaBody = document.getElementById("tablaBody");
const seccionSelect = document.getElementById("seccionSelect");
const btnToggleCam = document.getElementById("btnToggleCam");
const btnHoldScan = document.getElementById("btnHoldScan");
const manualCodeInput = document.getElementById("manualCode");
const btnAddManual = document.getElementById("btnAddManual");
const fileInput = document.getElementById("fileInput");
const catalogInput = document.getElementById("catalogInput");
const btnExport = document.getElementById("btnExport");
const btnReset = document.getElementById("btnReset");

const btnUndo = document.createElement("button");
btnUndo.id = "btnUndo";
btnUndo.textContent = "Deshacer último";
btnReset.parentNode.insertBefore(btnUndo, btnReset);

function guardarJSON(key, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
    } catch (_) { }
}

function cargarJSON(key) {
    try {
        const raw = localStorage.getItem(key);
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

function normalizarCodigo(cod) {
    return String(cod || "").trim().replace(/^0+/, "");
}

function buscarEnCatalogo(codigoLimpio) {
    let found = catalogoRef.find((c) => c.codigo === codigoLimpio);
    if (found) return found;
    const norm = normalizarCodigo(codigoLimpio);
    if (norm) {
        found = catalogoRef.find((c) => normalizarCodigo(c.codigo) === norm);
    }
    return found || null;
}

function buscarItemPorCodigo(codigoLimpio, seccionActiva) {
    let match = items.find(
        (x) => x.codigo === codigoLimpio && (seccionActiva === "TODAS" || x.seccion === seccionActiva)
    );
    if (match) return { item: match, deOtraSeccion: false };

    match = items.find((x) => x.codigo === codigoLimpio);
    if (match) {
        const deOtra = seccionActiva !== "TODAS" && match.seccion !== seccionActiva;
        return { item: match, deOtraSeccion: deOtra };
    }

    const norm = normalizarCodigo(codigoLimpio);
    if (norm) {
        match = items.find((x) => normalizarCodigo(x.codigo) === norm);
        if (match) {
            const deOtra = seccionActiva !== "TODAS" && match.seccion !== seccionActiva;
            return { item: match, deOtraSeccion: deOtra };
        }
    }

    return { item: null, deOtraSeccion: false };
}

function clasificarFila(item, seccionActiva) {
    const dif = item.fisico - item.base;
    const otraSec = seccionActiva !== "TODAS" && item.seccion && item.seccion !== "TODAS" && item.seccion !== seccionActiva;

    if (item.fisico < item.base) {
        return { code: "FALTANTE", hex: "FFCCCC", label: "ROJO - FALTANTE" };
    }
    if (item.base === 0 && item.fisico > 0) {
        return {
            code: otraSec ? "SOBRANTE_OTRA_SECCION_SIN_BASE" : "SOBRANTE_SIN_EXISTENCIA",
            hex: "FFD8A8",
            label: "NARANJA - SOBRANTE SIN EXISTENCIA"
        };
    }
    if (item.base > 0 && item.fisico > item.base) {
        return {
            code: otraSec ? "SOBRANTE_OTRA_SECCION_CON_BASE" : "SOBRANTE_CON_EXISTENCIA",
            hex: "FFF3BF",
            label: "AMARILLO - SOBRANTE CON EXISTENCIA"
        };
    }
    if (otraSec && item.fisico > 0) {
        return { code: "OTRA_SECCION", hex: "FFD8A8", label: "NARANJA - OTRA SECCIÓN" };
    }
    return { code: "OK", hex: null, label: dif === 0 ? "CUADRA" : `${dif}` };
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
    const { item, deOtraSeccion } = buscarItemPorCodigo(codigo, seccionActiva);

    if (item) {
        item.fisico += 1;
        if (deOtraSeccion) item.fueraSeccion = true;
        historialAcciones.push({ tipo: "SUMAR", codigo: item.codigo, marcoFueraSeccion: deOtraSeccion });

        if (deOtraSeccion) {
            estadoEl.innerHTML = `<span class="dif">¡OTRA SECCIÓN (${item.seccion})! +1</span> <b>${item.codigo}</b> (${item.info}) -> Físico: <b>${item.fisico}</b>`;
        } else {
            estadoEl.innerHTML = `<span class="ok">+1</span> <b>${item.codigo}</b> (${item.info}) -> Físico: <b>${item.fisico}</b>`;
        }
    } else {
        const ref = buscarEnCatalogo(codigo);
        const seccionAsignada = ref && ref.seccion !== "TODAS"
            ? ref.seccion
            : (seccionActiva === "TODAS" ? "GENERAL" : seccionActiva);
        const deOtraEnCatalogo = Boolean(ref && seccionActiva !== "TODAS" && ref.seccion !== "TODAS" && ref.seccion !== seccionActiva);

        const nuevoItem = {
            codigo,
            info: ref ? ref.info : "Agregado en conteo (No en catálogo)",
            seccion: seccionAsignada,
            base: 0,
            fisico: 1,
            nuevo: !ref,
            fueraSeccion: deOtraEnCatalogo || !ref,
            desdeCatalogo: Boolean(ref)
        };
        items.unshift(nuevoItem);
        historialAcciones.push({ tipo: "CREAR_NUEVO", codigo });

        if (ref) {
            estadoEl.innerHTML = `<span class="nuevo">CATÁLOGO +1</span> <b>${codigo}</b> (${ref.info}) [Base: 0 -> Físico: <b>1</b>]`;
        } else {
            estadoEl.innerHTML = `<span class="nuevo">NUEVO +1</span> <b>${codigo}</b> no estaba en inventario ni catálogo`;
        }
    }

    guardarJSON(STORAGE_KEY, items);
    if (navigator.vibrate) navigator.vibrate(65);
    beep();
    renderTabla();
}

btnUndo.addEventListener("click", () => {
    const ultima = historialAcciones.pop();
    if (!ultima) {
        estadoEl.textContent = "No hay acciones recientes para deshacer.";
        return;
    }

    if (ultima.tipo === "CREAR_NUEVO") {
        const idx = items.findIndex((x) => x.codigo === ultima.codigo);
        if (idx !== -1) {
            items.splice(idx, 1);
            estadoEl.textContent = `Deshecho: se eliminó código ${ultima.codigo}.`;
        }
    } else if (ultima.tipo === "SUMAR") {
        const target = items.find((x) => x.codigo === ultima.codigo);
        if (target && target.fisico > 0) {
            target.fisico -= 1;
            if (ultima.marcoFueraSeccion && target.fisico === 0) target.fueraSeccion = false;
            estadoEl.textContent = `Deshecho: -1 en ${target.codigo} (Físico: ${target.fisico}).`;
        }
    }

    guardarJSON(STORAGE_KEY, items);
    renderTabla();
});

function renderTabla() {
    const seccionActiva = seccionSelect.value;
    const filtrados =
        seccionActiva === "TODAS"
            ? items
            : items.filter((x) => x.seccion === seccionActiva || x.fueraSeccion || x.nuevo || x.fisico > 0);

    const ordenados = [...filtrados].sort((a, b) => {
        const aAlert = a.fisico > 0 || a.fueraSeccion || a.nuevo ? 1 : 0;
        const bAlert = b.fisico > 0 || b.fueraSeccion || b.nuevo ? 1 : 0;
        return bAlert - aAlert;
    });

    tablaBody.innerHTML = ordenados
        .map((x) => {
            const dif = x.fisico - x.base;
            const estado = clasificarFila(x, seccionActiva);
            const difClass = estado.code === "OK" ? "ok" : "dif";
            const difTexto = x.nuevo ? "NUEVO" : dif > 0 ? `+${dif}` : `${dif}`;
            const filaEstilo =
                estado.code === "FALTANTE"
                    ? 'style="background:#3b1414;"'
                    : estado.code.includes("SOBRANTE_SIN_EXISTENCIA") || estado.code.includes("OTRA_SECCION")
                        ? 'style="background:#3d240b;"'
                        : estado.code.includes("SOBRANTE_CON_EXISTENCIA")
                            ? 'style="background:#38310b;"'
                            : "";

            return `
        <tr ${filaEstilo}>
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

function extraerFilasInventario(arrayBuffer, esCatalogoSolo) {
    const workbook = XLSX.read(arrayBuffer, { type: "array" });
    const hoja = workbook.Sheets[workbook.SheetNames[0]];
    const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: "" });

    let idxCodigo = -1, idxDesc = -1, idxExist = -1, filaEncabezado = -1;

    for (let i = 0; i < filas.length; i++) {
        const row = filas[i].map((c) => String(c).trim().toLowerCase());
        const cIdx = row.findIndex((c) => c.includes("código") || c.includes("codigo"));
        const dIdx = row.findIndex((c) => c.includes("descripción") || c.includes("descripcion"));
        const eIdx = row.findIndex((c) => c.includes("existencia"));
        if (cIdx !== -1 && (esCatalogoSolo ? dIdx !== -1 || eIdx !== -1 : eIdx !== -1)) {
            filaEncabezado = i;
            idxCodigo = cIdx;
            idxDesc = dIdx;
            idxExist = eIdx;
            break;
        }
    }

    if (filaEncabezado === -1) return null;

    const salida = [];
    for (let i = filaEncabezado + 1; i < filas.length; i++) {
        const r = filas[i];
        const codigo = String(r[idxCodigo] || "").trim();
        if (!codigo) continue;
        const info = idxDesc !== -1 ? String(r[idxDesc] || "").trim() : "Sin descripción";
        const base = idxExist !== -1 ? Number(String(r[idxExist] || "0").replace(/,/g, "")) || 0 : 0;
        salida.push({
            codigo,
            info,
            seccion: detectarSeccion(info),
            base,
            fisico: 0,
            nuevo: false,
            fueraSeccion: false,
            desdeCatalogo: false
        });
    }
    return salida;
}

fileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const cargados = extraerFilasInventario(buffer, false);
    if (!cargados) {
        estadoEl.textContent = "No se encontraron las columnas Código y Existencia en el Excel.";
        return;
    }
    items = cargados;
    historialAcciones = [];
    guardarJSON(STORAGE_KEY, items);
    renderTabla();
    estadoEl.textContent = `Inventario cargado: ${items.length} artículos listos.`;
});

catalogInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const refFilas = extraerFilasInventario(buffer, true);
    if (!refFilas) {
        estadoEl.textContent = "No se pudo leer el catálogo de referencia.";
        return;
    }
    catalogoRef = refFilas.map((x) => ({ codigo: x.codigo, info: x.info, seccion: x.seccion }));
    guardarJSON(CATALOG_KEY, catalogoRef);
    estadoEl.textContent = `Catálogo de referencia cargado: ${catalogoRef.length} códigos disponibles.`;
});

btnExport.addEventListener("click", () => {
    const seccionActiva = seccionSelect.value;
    const listaExportar =
        seccionActiva === "TODAS"
            ? items
            : items.filter((x) => x.seccion === seccionActiva || x.fueraSeccion || x.nuevo || x.fisico > 0);

    const filasObj = listaExportar.map((x) => {
        const estado = clasificarFila(x, seccionActiva);
        return {
            Codigo: x.codigo,
            Descripcion: x.info,
            Seccion_Articulo: x.seccion,
            Seccion_Conteo: seccionActiva,
            Existencia_Base: x.base,
            Conteo_Fisico: x.fisico,
            Diferencia: x.fisico - x.base,
            Estado_Color: estado.label,
            _hex: estado.hex
        };
    });

    const cleanRows = filasObj.map(({ _hex, ...rest }) => rest);
    const ws = XLSX.utils.json_to_sheet(cleanRows);

    // Aplicar color de fondo (rojo, naranja, amarillo) a cada fila con alerta
    const range = XLSX.utils.decode_range(ws["!ref"]);
    for (let r = 1; r <= range.e.r; r++) {
        const hex = filasObj[r - 1]?._hex;
        if (!hex) continue;
        for (let c = range.s.c; c <= range.e.c; c++) {
            const addr = XLSX.utils.encode_cell({ r, c });
            if (!ws[addr]) continue;
            ws[addr].s = {
                fill: { patternType: "solid", fgColor: { rgb: hex } }
            };
        }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, seccionActiva === "TODAS" ? "Inventario" : seccionActiva);
    const nombreArchivo =
        seccionActiva === "TODAS" ? "conteo_inventario.xlsx" : `conteo_${seccionActiva.toLowerCase()}.xlsx`;
    XLSX.writeFile(wb, nombreArchivo);
});

btnReset.addEventListener("click", () => {
    const ok = confirm("¿Seguro que quieres reiniciar todo el conteo físico a 0? Esta acción no se puede deshacer.");
    if (!ok) return;

    items.forEach((x) => {
        x.fisico = 0;
        x.fueraSeccion = false;
    });
    items = items.filter((x) => !x.nuevo && !x.desdeCatalogo);
    historialAcciones = [];
    guardarJSON(STORAGE_KEY, items);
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