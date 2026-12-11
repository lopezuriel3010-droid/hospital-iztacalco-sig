(() => {
  "use strict";

  const DATA_URL = "./data/base_iztacalco.geojson";
  const HOSPITALS_URL = "./data/hospitales_cdmx.geojson";
  const STRATEGIC_APTITUD_MIN = 0.65;

  const CDMX_VIEW = {
    center: [-99.1332, 19.375],
    zoom: 10.6,
    pitch: 0,
    bearing: 0,
  };

  const IZTACALCO_FALLBACK_BOUNDS = [
    [-99.137, 19.381],
    [-99.061, 19.423],
  ];

  // Estilo CartoDB Positron Vector GL (sin API key, ideal para proyector)
  const BASEMAP_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

  // --- Conversor exacto EPSG:32614 (WGS 84 / UTM Zona 14N) -> EPSG:4326 ---
  function utm14NToLngLat(easting, northing) {
    const a = 6378137.0;
    const f = 1 / 298.257223563;
    const k0 = 0.9996;
    const e2 = 2 * f - f * f;
    const ep2 = e2 / (1 - e2);
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

    const x = easting - 500000.0;
    const y = northing;

    const M = y / k0;
    const mu =
      M /
      (a *
        (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));

    const phi1 =
      mu +
      ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
      ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
      ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
      ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

    const sinPhi1 = Math.sin(phi1);
    const cosPhi1 = Math.cos(phi1);
    const tanPhi1 = Math.tan(phi1);

    const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
    const T1 = tanPhi1 * tanPhi1;
    const C1 = ep2 * cosPhi1 * cosPhi1;
    const R1 =
      (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
    const D = x / (N1 * k0);

    const latRad =
      phi1 -
      ((N1 * tanPhi1) / R1) *
        ((D * D) / 2 -
          ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) /
            24 +
          ((61 +
            90 * T1 +
            298 * C1 +
            45 * T1 * T1 -
            252 * ep2 -
            3 * C1 * C1) *
            Math.pow(D, 6)) /
            720);

    const lon0Rad = (-99 * Math.PI) / 180;
    const lonRad =
      lon0Rad +
      (D -
        ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
        ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) *
          Math.pow(D, 5)) /
          120) /
        cosPhi1;

    return [(lonRad * 180) / Math.PI, (latRad * 180) / Math.PI];
  }

  function convertCoordsRecursive(coords, isUtm, bounds) {
    if (typeof coords[0] === "number") {
      const lngLat = isUtm ? utm14NToLngLat(coords[0], coords[1]) : [coords[0], coords[1]];
      if (bounds) {
        if (lngLat[0] < bounds[0][0]) bounds[0][0] = lngLat[0];
        if (lngLat[1] < bounds[0][1]) bounds[0][1] = lngLat[1];
        if (lngLat[0] > bounds[1][0]) bounds[1][0] = lngLat[0];
        if (lngLat[1] > bounds[1][1]) bounds[1][1] = lngLat[1];
      }
      return lngLat;
    }
    return coords.map((child) => convertCoordsRecursive(child, isUtm, bounds));
  }

  function detectUtm32614(geojson) {
    const crsName = geojson?.crs?.properties?.name || "";
    if (crsName.includes("32614")) return true;
    const first = geojson?.features?.find((f) => f?.geometry?.coordinates);
    if (!first) return false;
    let ptr = first.geometry.coordinates;
    while (Array.isArray(ptr) && Array.isArray(ptr[0])) {
      ptr = ptr[0];
    }
    return Array.isArray(ptr) && (Math.abs(ptr[0]) > 180 || Math.abs(ptr[1]) > 90);
  }

  function getGeometrySignature(geometry) {
    if (!geometry || !geometry.coordinates) return "";
    let ring = geometry.coordinates;
    const partCount = Array.isArray(ring) ? ring.length : 0;
    while (Array.isArray(ring) && Array.isArray(ring[0]) && typeof ring[0][0] !== "number") {
      ring = ring[0];
    }
    if (!Array.isArray(ring) || ring.length === 0) return geometry.type;
    const p0 = ring[0];
    const pQ = ring[Math.floor(ring.length / 4)];
    const pMid = ring[Math.floor(ring.length / 2)];
    const pLast = ring[ring.length - 1];
    return `${geometry.type}|${partCount}|${ring.length}|${p0[0].toFixed(2)},${p0[1].toFixed(2)}|${pQ[0].toFixed(2)},${pQ[1].toFixed(2)}|${pMid[0].toFixed(2)},${pMid[1].toFixed(2)}|${pLast[0].toFixed(2)},${pLast[1].toFixed(2)}`;
  }

  function mergeNonNullProps(target, source) {
    for (const [k, v] of Object.entries(source)) {
      if (v === null || v === undefined || v === "" || v === "N/A") continue;
      if (
        target[k] === null ||
        target[k] === undefined ||
        target[k] === "" ||
        target[k] === "N/A"
      ) {
        target[k] = v;
      }
    }
  }

  /**
   * Separa dinámicamente los GeoJSON cargados por tipo de geometría
   * (Point/MultiPoint, LineString/MultiLineString, Polygon/MultiPolygon)
   * y por sus atributos temáticos (capa base de aptitud vs zonas óptimas).
   */
  function separateAndPrepareLayers(collections) {
    const iztacalcoBounds = [
      [Infinity, Infinity],
      [-Infinity, -Infinity],
    ];

    const pointFeatures = [];
    const lineFeatures = [];
    const polygonBuckets = new Map();
    let anyUtm = false;

    for (const geojson of collections) {
      if (!geojson) continue;
      const isUtm = detectUtm32614(geojson);
      if (isUtm) anyUtm = true;
      const features = Array.isArray(geojson.features) ? geojson.features : [];

      for (const feature of features) {
        const geom = feature?.geometry;
        if (!geom || !geom.type) continue;

        const props = { ...(feature.properties || {}) };
        const gType = geom.type;
        const trackBounds = gType === "Polygon" || gType === "MultiPolygon";
        const convertedGeom = {
          type: gType,
          coordinates: convertCoordsRecursive(
            geom.coordinates,
            isUtm,
            trackBounds ? iztacalcoBounds : null
          ),
        };

        if (gType === "Point" || gType === "MultiPoint") {
          pointFeatures.push({
            type: "Feature",
            properties: props,
            geometry: convertedGeom,
          });
        } else if (gType === "LineString" || gType === "MultiLineString") {
          lineFeatures.push({
            type: "Feature",
            properties: props,
            geometry: convertedGeom,
          });
        } else if (gType === "Polygon" || gType === "MultiPolygon") {
          const sig = getGeometrySignature(geom);
          const existing = polygonBuckets.get(sig);
          if (!existing) {
            polygonBuckets.set(sig, {
              type: "Feature",
              properties: props,
              geometry: convertedGeom,
            });
          } else {
            const newIsHosp = props.layer === "iztac_hosp_resum1";
            const curIsHosp = existing.properties.layer === "iztac_hosp_resum1";
            const newApt = Number(props.aptitud) || 0;
            const curApt = Number(existing.properties.aptitud) || 0;
            const shouldPromote =
              (newIsHosp && !curIsHosp) ||
              (newIsHosp && curIsHosp && newApt > curApt);

            if (shouldPromote) {
              const merged = { ...props };
              mergeNonNullProps(merged, existing.properties);
              existing.properties = merged;
            } else {
              mergeNonNullProps(existing.properties, props);
            }
          }
        }
      }
    }

    const aptitudFeatures = Array.from(polygonBuckets.values());
    const strategicFeatures = aptitudFeatures.filter(
      (f) => Number(f.properties?.aptitud) >= STRATEGIC_APTITUD_MIN
    );

    const hasValidBounds =
      Number.isFinite(iztacalcoBounds[0][0]) &&
      Number.isFinite(iztacalcoBounds[0][1]) &&
      Number.isFinite(iztacalcoBounds[1][0]) &&
      Number.isFinite(iztacalcoBounds[1][1]);

    return {
      isUtm: anyUtm,
      bounds: hasValidBounds ? iztacalcoBounds : IZTACALCO_FALLBACK_BOUNDS,
      aptitudFC: { type: "FeatureCollection", features: aptitudFeatures },
      strategicFC: { type: "FeatureCollection", features: strategicFeatures },
      hospitalsFC: { type: "FeatureCollection", features: pointFeatures },
      linesFC: { type: "FeatureCollection", features: lineFeatures },
    };
  }

  // Crea icono médico vectorial en Canvas para MapLibre
  function createHospitalMarkerImage() {
    const size = 64;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");

    // Sombra suave
    ctx.beginPath();
    ctx.arc(32, 34, 24, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15, 23, 42, 0.22)";
    ctx.fill();

    // Círculo rojo médico + borde blanco
    ctx.beginPath();
    ctx.arc(32, 30, 22, 0, Math.PI * 2);
    ctx.fillStyle = "#dc2626";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();

    // Cruz médica blanca
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(28, 18, 8, 24);
    ctx.fillRect(20, 26, 24, 8);

    return ctx.getImageData(0, 0, size, size);
  }

  // Formateo limpio de valores (sin vacíos, null ni undefined)
  function isPresent(val) {
    if (val === null || val === undefined) return false;
    if (typeof val === "string") {
      const t = val.trim();
      return t !== "" && t.toLowerCase() !== "null" && t.toLowerCase() !== "n/a";
    }
    if (Array.isArray(val)) return val.length > 0;
    return true;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatNumber(val, decimals = 0) {
    const num = Number(val);
    if (!Number.isFinite(num)) return null;
    return num.toLocaleString("es-MX", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatPobreza(val) {
    if (!isPresent(val)) return null;
    if (Array.isArray(val) && val.length === 2) {
      return `${val[0]}% – ${val[1]}%`;
    }
    if (typeof val === "string") {
      const m = val.match(/[\[(]\s*([\d.]+)\s*,\s*([\d.]+)\s*[\])]/);
      if (m) return `${m[1]}% – ${m[2]}%`;
      return val;
    }
    return String(val);
  }

  function barColorForScore(score) {
    if (score >= 0.65) return "#065f46";
    if (score >= 0.55) return "#0d9488";
    if (score >= 0.4) return "#2563eb";
    return "#64748b";
  }

  function buildProgressBar(label, rawValue, customColor) {
    const num = Number(rawValue);
    if (!Number.isFinite(num)) return "";
    const clamped = Math.max(0, Math.min(1, num));
    const pct = Math.round(clamped * 100);
    const color = customColor || barColorForScore(clamped);

    return `
      <div class="bar-row">
        <div class="bar-row__top">
          <span>${escapeHtml(label)}</span>
          <span>${clamped.toFixed(2)} (${pct}%)</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${pct}%;background:${color};"></div>
        </div>
      </div>
    `;
  }

  function buildPolygonPopupHtml(props) {
    const apt = Number(props.aptitud);
    const isStrategic = Number.isFinite(apt) && apt >= STRATEGIC_APTITUD_MIN;

    const bars = [
      buildProgressBar("Aptitud territorial (aptitud)", props.aptitud),
      buildProgressBar("Déficit hospitalario (deficit_hosp_mean)", props.deficit_hosp_mean, "#dc2626"),
      buildProgressBar("Densidad normalizada (dens_norm)", props.dens_norm, "#0284c7"),
      buildProgressBar("Vulnerabilidad pob. (pob_norm)", props.pob_norm, "#7c3aed"),
    ].filter(Boolean);

    const rows = [];
    const addRow = (label, value) => {
      if (isPresent(value)) {
        rows.push(`<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`);
      }
    };

    addRow("Alcaldía", props.NOMGEO);
    addRow("CVEGEO", props.CVEGEO);
    if (isPresent(props.PobTot2020)) {
      addRow("Población total (2020)", formatNumber(props.PobTot2020, 0));
    }
    if (isPresent(props.DenPob2020_hab_km2_mean)) {
      addRow("Densidad media", `${formatNumber(props.DenPob2020_hab_km2_mean, 0)} hab/km²`);
    }
    addRow("Rango de pobreza", formatPobreza(props.POBREZA));
    addRow("Geología / Suelo", props.TIPO_max);
    addRow("Hospital más cercano", props.NOMBRE_D_6_max);
    addRow("Nivel de atención", props.NIVEL_ATEN_max);
    if (isPresent(props.distance_mean)) {
      addRow("Distancia al hospital", `${formatNumber(props.distance_mean, 0)} m`);
    }

    const title = isStrategic
      ? "Zona Estratégica Propuesta"
      : "Evaluación Territorial — Iztacalco";
    const badge = isStrategic ? "Aptitud Óptima" : "Polígono de Análisis";

    return `
      <div class="popup-card">
        <div class="popup-card__header ${isStrategic ? "popup-card__header--strategic" : ""}">
          <span class="popup-card__badge">${badge}</span>
          <h3 class="popup-card__title">${title}</h3>
        </div>
        <div class="popup-card__body">
          ${bars.length ? `<div class="popup-bars">${bars.join("")}</div>` : ""}
          ${rows.length ? `<table class="popup-attrs"><tbody>${rows.join("")}</tbody></table>` : ""}
        </div>
      </div>
    `;
  }

  function isCleanHospitalValue(val) {
    if (!isPresent(val)) return false;
    const norm = String(val).trim().toUpperCase();
    return norm !== "NO ESPECIFICADO" && norm !== "NO TIENE" && norm !== "99999" && norm !== "99";
  }

  function buildPointPopupHtml(props) {
    const title = props.NOMBRE_D_6 || props.NOMBRE || props.nombre || "Hospital Público";
    const status = isCleanHospitalValue(props.ESTATUS_DE) ? props.ESTATUS_DE : "Hospital Público";

    const rows = [];
    const addRow = (label, value) => {
      if (isCleanHospitalValue(value)) {
        rows.push(`<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`);
      }
    };

    const inst = isCleanHospitalValue(props.CLAVE_DE_3) && isCleanHospitalValue(props.NOMBRE_D_3)
      ? `${props.CLAVE_DE_3} — ${props.NOMBRE_D_3}`
      : props.NOMBRE_D_3 || props.CLAVE_DE_3;

    addRow("Institución", inst);
    addRow("Tipo de unidad", props.NOMBRE_D_4);
    addRow("Nivel de atención", props.NIVEL_ATEN);
    addRow("Estatus", props.ESTATUS_DE);
    addRow("Alcaldía", props.NOMBRE_DEL);
    addRow("Colonia", props.ASENTAMIEN);

    const addressParts = [props.VIALIDAD, isCleanHospitalValue(props.NUMERO_EXT) ? `#${props.NUMERO_EXT}` : null].filter(isCleanHospitalValue);
    addRow("Dirección", addressParts.join(" "));
    addRow("C.P.", props.CODIGO_POS);
    addRow("CLUES", props.CLUES);

    if (Number(props.TOTAL_DE_C) > 0) {
      addRow("Consultorios", formatNumber(props.TOTAL_DE_C, 0));
    }
    if (Number(props.TOTAL_DE_1) > 0) {
      addRow("Camas totales", formatNumber(props.TOTAL_DE_1, 0));
    }
    addRow("Horario", props.HORARIO_DE);

    return `
      <div class="popup-card">
        <div class="popup-card__header" style="background:#b91c1c;">
          <span class="popup-card__badge">${escapeHtml(status)}</span>
          <h3 class="popup-card__title">${escapeHtml(title)}</h3>
        </div>
        <div class="popup-card__body">
          ${rows.length ? `<table class="popup-attrs"><tbody>${rows.join("")}</tbody></table>` : "<p>Sin atributos adicionales.</p>"}
        </div>
      </div>
    `;
  }

  // Inicialización principal
  const map = new maplibregl.Map({
    container: "map",
    style: BASEMAP_STYLE,
    center: [-99.102, 19.399],
    zoom: 12.6,
    attributionControl: { compact: true },
  });

  map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-left");

  // Referencias UI
  const appEl = document.getElementById("app");
  const sidebarEl = document.getElementById("sidebar");
  const loaderEl = document.getElementById("loader");
  const loaderTextEl = document.getElementById("loader-text");
  const dataStatusEl = document.getElementById("data-status");

  const statAgebEl = document.getElementById("stat-ageb");
  const statStrategicEl = document.getElementById("stat-strategic");
  const statHospitalsEl = document.getElementById("stat-hospitals");

  const metaAptitudEl = document.getElementById("meta-aptitud");
  const metaStrategicEl = document.getElementById("meta-strategic");
  const metaHospitalsEl = document.getElementById("meta-hospitals");
  const noticeHospitalsEl = document.getElementById("notice-hospitals");

  const toggleAptitud = document.getElementById("toggle-aptitud");
  const toggleStrategic = document.getElementById("toggle-strategic");
  const toggleHospitals = document.getElementById("toggle-hospitals");

  const opacityAptitud = document.getElementById("opacity-aptitud");
  const opacityStrategic = document.getElementById("opacity-strategic");
  const opacityHospitals = document.getElementById("opacity-hospitals");

  const valOpacityAptitud = document.getElementById("val-opacity-aptitud");
  const valOpacityStrategic = document.getElementById("val-opacity-strategic");
  const valOpacityHospitals = document.getElementById("val-opacity-hospitals");

  let iztacalcoBounds = IZTACALCO_FALLBACK_BOUNDS;
  let activePopup = null;

  function setLayerGroupVisibility(layerIds, visible) {
    const visibility = visible ? "visible" : "none";
    for (const id of layerIds) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", visibility);
      }
    }
  }

  function applyAptitudOpacity(pct) {
    const val = pct / 100;
    valOpacityAptitud.textContent = `${pct}%`;
    if (map.getLayer("aptitud-fill")) {
      map.setPaintProperty("aptitud-fill", "fill-opacity", val);
    }
    if (map.getLayer("aptitud-outline")) {
      map.setPaintProperty("aptitud-outline", "line-opacity", Math.min(1, val * 0.75));
    }
  }

  function applyStrategicOpacity(pct) {
    const val = pct / 100;
    valOpacityStrategic.textContent = `${pct}%`;
    if (map.getLayer("strategic-fill")) {
      map.setPaintProperty("strategic-fill", "fill-opacity", val * 0.28);
    }
    if (map.getLayer("strategic-casing")) {
      map.setPaintProperty("strategic-casing", "line-opacity", val);
    }
    if (map.getLayer("strategic-outline")) {
      map.setPaintProperty("strategic-outline", "line-opacity", val);
    }
  }

  function applyHospitalsOpacity(pct) {
    const val = pct / 100;
    valOpacityHospitals.textContent = `${pct}%`;
    if (map.getLayer("hospitals-symbol")) {
      map.setPaintProperty("hospitals-symbol", "icon-opacity", val);
    }
  }

  // Controles de panel lateral, leyenda y vistas
  function setSidebarOpen(open) {
    sidebarEl.classList.toggle("is-collapsed", !open);
    document.getElementById("btn-toggle-sidebar").setAttribute("aria-expanded", String(open));
    setTimeout(() => map.resize(), 260);
  }

  document.getElementById("btn-toggle-sidebar").addEventListener("click", () => {
    setSidebarOpen(sidebarEl.classList.contains("is-collapsed"));
  });

  document.getElementById("btn-collapse-sidebar").addEventListener("click", () => {
    setSidebarOpen(false);
  });

  document.getElementById("btn-toggle-legend").addEventListener("click", (e) => {
    const body = document.getElementById("legend-body");
    const isHidden = body.classList.toggle("hidden");
    e.currentTarget.textContent = isHidden ? "+" : "−";
    e.currentTarget.setAttribute("aria-expanded", String(!isHidden));
  });

  document.getElementById("btn-view-cdmx").addEventListener("click", () => {
    map.flyTo({ ...CDMX_VIEW, duration: 900 });
  });

  document.getElementById("btn-view-iztacalco").addEventListener("click", () => {
    map.fitBounds(iztacalcoBounds, { padding: 48, duration: 900 });
  });

  // Modo presentación (pantalla completa + ocultar panel lateral)
  const presentationLabel = document.getElementById("label-presentation");
  document.getElementById("btn-presentation").addEventListener("click", async () => {
    const isFullscreen = Boolean(document.fullscreenElement);
    try {
      if (!isFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback si el navegador bloquea Fullscreen API
      const active = appEl.classList.toggle("is-presentation");
      presentationLabel.textContent = active ? "Salir Presentación" : "Modo Presentación";
      setTimeout(() => map.resize(), 260);
    }
  });

  document.addEventListener("fullscreenchange", () => {
    const active = Boolean(document.fullscreenElement);
    appEl.classList.toggle("is-presentation", active);
    presentationLabel.textContent = active ? "Salir Presentación" : "Modo Presentación";
    setTimeout(() => map.resize(), 260);
  });

  toggleAptitud.addEventListener("change", (e) => {
    setLayerGroupVisibility(["aptitud-fill", "aptitud-outline"], e.target.checked);
  });

  toggleStrategic.addEventListener("change", (e) => {
    setLayerGroupVisibility(["strategic-fill", "strategic-casing", "strategic-outline"], e.target.checked);
  });

  toggleHospitals.addEventListener("change", (e) => {
    setLayerGroupVisibility(["hospitals-symbol"], e.target.checked);
  });

  opacityAptitud.addEventListener("input", (e) => applyAptitudOpacity(Number(e.target.value)));
  opacityStrategic.addEventListener("input", (e) => applyStrategicOpacity(Number(e.target.value)));
  opacityHospitals.addEventListener("input", (e) => applyHospitalsOpacity(Number(e.target.value)));

  // Carga del mapa y GeoJSON
  map.on("load", async () => {
    try {
      map.addImage("hospital-marker", createHospitalMarkerImage(), { pixelRatio: 2 });

      loaderTextEl.textContent = "Descargando capas GeoJSON…";
      const [baseResp, hospResp] = await Promise.all([
        fetch(DATA_URL),
        fetch(HOSPITALS_URL).catch(() => null),
      ]);

      if (!baseResp.ok) {
        throw new Error(`HTTP ${baseResp.status} al leer ${DATA_URL}`);
      }

      loaderTextEl.textContent = "Separando geometrías y reproyectando UTM 14N → WGS84…";
      const rawBase = await baseResp.json();
      const rawHosp = hospResp && hospResp.ok ? await hospResp.json() : null;

      const { isUtm, bounds, aptitudFC, strategicFC, hospitalsFC } =
        separateAndPrepareLayers([rawBase, rawHosp]);

      iztacalcoBounds = bounds;

      // Actualizar contadores reales en la UI
      statAgebEl.textContent = aptitudFC.features.length.toLocaleString("es-MX");
      statStrategicEl.textContent = strategicFC.features.length.toLocaleString("es-MX");
      statHospitalsEl.textContent = hospitalsFC.features.length.toLocaleString("es-MX");

      metaAptitudEl.textContent = `MultiPolygon · ${aptitudFC.features.length.toLocaleString("es-MX")} elem.`;
      metaStrategicEl.textContent = `MultiPolygon · ${strategicFC.features.length.toLocaleString("es-MX")} elem. (≥ ${STRATEGIC_APTITUD_MIN})`;
      metaHospitalsEl.textContent = `Point · ${hospitalsFC.features.length.toLocaleString("es-MX")} elem.`;

      if (hospitalsFC.features.length === 0) {
        noticeHospitalsEl.classList.remove("hidden");
      }

      dataStatusEl.textContent = isUtm
        ? "EPSG:32614 reproyectado a WGS84 · Listo"
        : "WGS84 · Listo";

      // Fuentes independientes
      map.addSource("src-aptitud", { type: "geojson", data: aptitudFC });
      map.addSource("src-strategic", { type: "geojson", data: strategicFC });
      map.addSource("src-hospitals", { type: "geojson", data: hospitalsFC });

      // 1. Capa: Aptitud Territorial por AGEB (5 clases)
      map.addLayer({
        id: "aptitud-fill",
        type: "fill",
        source: "src-aptitud",
        paint: {
          "fill-color": [
            "step",
            ["coalesce", ["to-number", ["get", "aptitud"]], 0],
            "#cbd5e1", // < 0.25 Muy Baja
            0.25,
            "#93c5fd", // 0.25 - 0.39 Baja
            0.4,
            "#3b82f6", // 0.40 - 0.54 Media
            0.55,
            "#0d9488", // 0.55 - 0.64 Alta
            0.65,
            "#065f46", // >= 0.65 Muy Alta
          ],
          "fill-opacity": Number(opacityAptitud.value) / 100,
        },
      });

      map.addLayer({
        id: "aptitud-outline",
        type: "line",
        source: "src-aptitud",
        paint: {
          "line-color": "#475569",
          "line-width": 0.45,
          "line-opacity": 0.5,
        },
      });

      // 2. Capa: Zonas Estratégicas Propuestas (borde resaltado alto contraste)
      map.addLayer({
        id: "strategic-fill",
        type: "fill",
        source: "src-strategic",
        paint: {
          "fill-color": "#facc15",
          "fill-opacity": (Number(opacityStrategic.value) / 100) * 0.28,
        },
      });

      map.addLayer({
        id: "strategic-casing",
        type: "line",
        source: "src-strategic",
        paint: {
          "line-color": "#ffffff",
          "line-width": 4,
          "line-opacity": Number(opacityStrategic.value) / 100,
        },
      });

      map.addLayer({
        id: "strategic-outline",
        type: "line",
        source: "src-strategic",
        paint: {
          "line-color": "#dc2626",
          "line-width": 2.2,
          "line-opacity": Number(opacityStrategic.value) / 100,
        },
      });

      // 3. Capa: Hospitales Públicos Existentes (Point con marcador médico)
      map.addLayer({
        id: "hospitals-symbol",
        type: "symbol",
        source: "src-hospitals",
        layout: {
          "icon-image": "hospital-marker",
          "icon-size": 0.72,
          "icon-allow-overlap": true,
        },
        paint: {
          "icon-opacity": Number(opacityHospitals.value) / 100,
        },
      });

      // Interactividad y Popups
      const interactiveLayers = ["hospitals-symbol", "strategic-fill", "aptitud-fill"];
      for (const layerId of interactiveLayers) {
        map.on("mouseenter", layerId, () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", layerId, () => {
          map.getCanvas().style.cursor = "";
        });
      }

      map.on("click", (e) => {
        const hitPoints = map.queryRenderedFeatures(e.point, {
          layers: ["hospitals-symbol"].filter((id) => map.getLayer(id)),
        });

        let html = "";
        if (hitPoints.length > 0) {
          html = buildPointPopupHtml(hitPoints[0].properties || {});
        } else {
          const hitPolys = map.queryRenderedFeatures(e.point, {
            layers: ["strategic-fill", "aptitud-fill"].filter((id) => map.getLayer(id)),
          });
          if (hitPolys.length === 0) return;
          html = buildPolygonPopupHtml(hitPolys[0].properties || {});
        }

        if (activePopup) activePopup.remove();
        activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: "340px" })
          .setLngLat(e.lngLat)
          .setHTML(html)
          .addTo(map);
      });

      map.fitBounds(iztacalcoBounds, { padding: 48, duration: 700 });
      loaderEl.classList.add("hidden");
    } catch (err) {
      console.error("Error inicializando el visor SIG:", err);
      loaderTextEl.textContent = `Error al cargar datos: ${err.message}`;
      dataStatusEl.textContent = "Error al cargar GeoJSON";
    }
  });
})();
