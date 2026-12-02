// src/core/layers/categoryPoints.ts
import { Map } from "mapbox-gl";
import { addOrSetSource } from "../map/utils";
import { selectPlace } from "../../components/place-selection";
import { listPlaces } from "../../lib/api/places";
import { listBusinessListings } from "../../lib/api/listings";
import {
  businessListingToFeature,
  type BusinessListingWithVerification,
} from "../../lib/businessListings";

export type CategoryLayerOptions = {
  initiallyVisible?: boolean; // default false
};

const CLUSTER_UI = {
  GLOW: "rgba(0, 167, 255, 0.22)", // soft aqua glow
  RING: "#00A7FF", // thin blue ring
  CORE: "#F4FBFF", // near-white core
  STROKE: "#0B2033", // dark navy stroke/text
  HALO: "rgba(255,255,255,0.85)", // text halo
};

// ---------------------- helpers ----------------------
function toLatLng(p: any) {
  const lat =
    p.location?.latitude ?? p.location?._lat ?? p.location?.lat ?? p.lat;
  const lng =
    p.location?.longitude ?? p.location?._long ?? p.location?.lng ?? p.lng;
  return { lat, lng };
}

// simple deterministic id from URL
// function hashId(str: string) {
//   let h = 5381;
//   for (let i = 0; i < str.length; i++) h = (h * 33) ^ str.charCodeAt(i);
//   return "img_" + (h >>> 0).toString(36);
// }

// // load an image URL and register it once
// async function ensureRuntimeImage(map: Map, id: string, url: string) {
//   if (map.hasImage(id)) return id;
//   const res = await fetch(url, { mode: "cors" });
//   const blob = await res.blob();
//   const bmp = await createImageBitmap(blob); // crisp + async
//   map.addImage(id, bmp, { pixelRatio: 2 }); // 2x for sharpness
//   return id;
// }

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

// ---------------------- built-in (Maki) icon mapping ----------------------
const MAKI_ICON_BY_CATEGORY: Record<string, string> = {
  hotels: "lodging-15",
  hotel: "lodging-15",
  restaurants: "lodging-15",
  // hospital: "hospital-15",
  hospitals: "hospital-15",
  security: "police-15",
  culture: "theatre-15",
  tourism: "theatre-15",
  culture_tourism: "theatre-15",
  competition: "stadium-15",
  transport: "stadium-15",
  bank: "bank-15",
};

const LOCAL_IMG_BY_CATEGORY: Record<string, string> = {
  business: "/markers/office_building.png",
  hotels: "/markers/hotel_0star.png",
  hotel: "/markers/hotel.png",
  restaurants: "/markers/restaurant.png",
  hospitals: "/markers/hospital.png",
  police: "/markers/police.png",
  artworks: "/markers/artgallery.png",
  attraction: "/markers/binoculars.png",
  castle: "/markers/castle.png",
  church: "/markers/church.png",
  gallery: "/markers/gallery.png",
  memorial: "/markers/memorial.png",
  mosque: "/markers/mosquee.png",
  monument: "/markers/monument.png",
  museum: "/markers/museum_artcraft.png",
  zoo: "/markers/zoo.png",
  viewpoints: "/markers/photo.png",
  competition: "/markers/stadium.png",
  transport: "/markers/bus.png",
  bank: "/markers/bank.png",
  atm: "/markers/atm.png",
  firestation: "/markers/fire.png",
  embassy: "/markers/embassy.png",
  consulate: "/markers/consulate.png",
  airport: "/markers/airport.png",
  bus: "/markers/bus.png",
  ferry: "/markers/ferry.png",
  railway: "/markers/railway.png",
  // fallback used when no mapping
  default: "/markers/pinother.png",
};

const LOCAL_IMG_BY_BUSINESS_CATEGORY: Record<string, string> = {
  hotel: "/markers/hotel_0star.png",
  appart: "/markers/apartment-1512.png",
  resto: "/markers/restaurant.png",
  concess: "/markers/car.png",
  boutique: "/markers/clothes.png",
  galerie: "/markers/photo.png",
  travel_agency: "/markers/pinother.png",
};

// deterministic id from path
function hashId(str: string) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = (h * 33) ^ str.charCodeAt(i);
  return "img_" + (h >>> 0).toString(36);
}

// load a local image path and register it once
async function ensureRuntimeImage(map: Map, id: string, url: string) {
  if (map.hasImage(id)) return id;
  let image: ImageBitmap | ImageData;

  try {
    const res = await fetch(url, { mode: "cors" });
    const blob = await res.blob();
    image = await createImageBitmap(blob);
  } catch {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 40;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(`Unable to create fallback marker for ${url}`);

    context.fillStyle = "#0f766e";
    context.beginPath();
    context.arc(16, 14, 10, 0, Math.PI * 2);
    context.lineTo(16, 38);
    context.lineTo(6, 20);
    context.closePath();
    context.fill();
    image = context.getImageData(0, 0, canvas.width, canvas.height);
  }

  // Multiple category layers can load the same marker concurrently.
  if (map.hasImage(id)) return id;

  try {
    map.addImage(id, image, { pixelRatio: 2 }); // 2x for crisp result
  } catch (error) {
    // Another concurrent loader may have registered it between the check and add.
    if (!map.hasImage(id)) throw error;
  }

  return id;
}

// helper: get local img path for a category
function imgPathForCategory(categoryId?: string) {
  const key = (categoryId || "").toLowerCase();
  return LOCAL_IMG_BY_CATEGORY[key] || LOCAL_IMG_BY_CATEGORY.default;
}

function imgPathForFeature(
  categoryId: string,
  properties?: Record<string, unknown> | null,
) {
  if (categoryId === "business") {
    const businessCategory = properties?.businessCategory;
    if (typeof businessCategory === "string") {
      return LOCAL_IMG_BY_BUSINESS_CATEGORY[businessCategory] ?? LOCAL_IMG_BY_CATEGORY.business;
    }
  }

  return imgPathForCategory(categoryId);
}

function iconForCategory(categoryId?: string) {
  return MAKI_ICON_BY_CATEGORY[`${categoryId ?? ""}`] || "marker-15";
}

// function ensurePinImage(map: Map, id = "pin-sdf-24") {
//   if (map.hasImage(id)) return id;

//   // Draw a small upside-down teardrop with a white center circle using Canvas.
//   const w = 48,
//     h = 64;
//   const canvas = document.createElement("canvas");
//   canvas.width = w;
//   canvas.height = h;
//   const ctx = canvas.getContext("2d")!;
//   ctx.clearRect(0, 0, w, h);

//   // Outer pin (teardrop)
//   ctx.beginPath();
//   // top arc
//   ctx.arc(w / 2, 12, 10, Math.PI, 0);
//   // bottom point
//   ctx.quadraticCurveTo(w / 2 + 10, 20, w / 2, h - 3);
//   ctx.quadraticCurveTo(w / 2 - 10, 20, w / 2 - 10, 12);
//   ctx.closePath();
//   ctx.fillStyle = "#3b82f6"; // base color; will be tinted via SDF 'icon-color' if needed
//   ctx.fill();

//   // inner white circle
//   ctx.beginPath();
//   ctx.arc(w / 2, 12, 6, 0, Math.PI * 2);
//   ctx.fillStyle = "#ffffff";
//   ctx.fill();

//   // Convert to ImageData for SDF-like usage (monochrome). If your map style needs true SDF,
//   // consider pre-generating an SDF sprite. For most cases, regular images work fine.
//   const img = ctx.getImageData(0, 0, w, h);
//   map.addImage(id, { width: w, height: h, data: img.data }, { pixelRatio: 2 });

//   return id;
// }

// ---------------------- Firestore fetchers ----------------------
async function getPlacesFeatures(categoryId: string) {
  const color = "#3b82f6";
  const ps = await listPlaces({ categoryId, scope: "all" });

  const features = ps
    .map((p) => {
      const { lat, lng } = toLatLng(p);
      if (typeof lat !== "number" || typeof lng !== "number") return null;

      return {
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [lng, lat] as [number, number],
        },
        properties: {
          __source: "firestore",
          id: p.id,
          title: p.name ?? "Untitled",
          title_fr: p.name_fr ?? p.nameFr ?? "",
          info: p.info ?? "",
          info_fr: p.info_fr ?? p.infoFr ?? "",
          address: p.address ?? "",
          rating: typeof p.rating === "number" ? p.rating : null,
          tags: parseStringArray(p.tags),
          pointColor: p.pointColor ?? null, // kept (unused in icons-only view)
          imageUrl: p.imageUrl ?? null,
          // brandTitle: p.brandTitle ?? null,
          // brandSubtitle: p.brandSubtitle ?? null,
          locationLabel: p.locationLabel ?? p.zone ?? "Unassigned",
          shortCode: p.shortCode ?? null,
          sportCount: typeof p.sportCount === "number" ? p.sportCount : null,
          sports: p.sports ?? null, // raw; normalized on click
          gradientFrom: p.gradientFrom ?? null,
          gradientTo: p.gradientTo ?? null,
          zoneName: p.zone || "Unassigned",
        },
      } as GeoJSON.Feature;
    })
    .filter(Boolean) as GeoJSON.Feature[];

  return {
    color,
    fc: { type: "FeatureCollection", features } as const,
  };
}

// ---------------------- cluster + icon layers (no circles) ----------------------
function addOrSetClusterSource(
  map: Map,
  sourceId: string,
  data: GeoJSON.FeatureCollection,
) {
  if (map.getSource(sourceId)) {
    const s = map.getSource(sourceId) as mapboxgl.GeoJSONSource;
    s.setData(data as any);
  } else {
    map.addSource(sourceId, {
      type: "geojson",
      data: data as any,
      cluster: true,
      clusterRadius: 50,
      clusterMaxZoom: 14,
    });
  }
}

function removeLayerIfExists(map: Map, id: string) {
  if (map.getLayer(id)) map.removeLayer(id);
}

async function addClusterLayers(
  map: Map,
  baseSourceId: string,
  data: GeoJSON.FeatureCollection,
  _aboveLayerId: string | undefined,
  categoryId: string,
  opts: CategoryLayerOptions = {},
) {
  const { initiallyVisible = false } = opts;
  const clusterSourceId = `${baseSourceId}-clustered`;

  const clusterLayerId = `${clusterSourceId}-clusters`;
  const countLayerId = `${clusterSourceId}-cluster-count`;
  const symbolLayerId = `${clusterSourceId}-symbols`;

  const features = (data.features || []) as Array<
    GeoJSON.Feature<GeoJSON.Point, Record<string, any>>
  >;

  // 1) Register the marker image required by each feature.
  const imagePaths = new globalThis.Map<string, string>();
  for (const f of features) {
    const imagePath = imgPathForFeature(categoryId, f.properties);
    const imageId = hashId(imagePath);
    imagePaths.set(imageId, imagePath);
    (f.properties ||= {})["__img"] = imageId;
    console.log("feature properties:", f.properties, "imagePath:", imagePath, "imageId:", imageId);
  }
  await Promise.all(
    [...imagePaths].map(([imageId, imagePath]) =>
      ensureRuntimeImage(map, imageId, imagePath),
    ),
  );

  // 3) (Re)create the clustered source with __img set
  addOrSetClusterSource(map, clusterSourceId, data);

  if (!map.getLayer(`${clusterSourceId}-clusters-glow`)) {
    map.addLayer({
      id: `${clusterSourceId}-clusters-glow`,
      type: "circle",
      source: clusterSourceId,
      layout: { visibility: initiallyVisible ? "visible" : "none" },
      filter: ["has", "point_count"],
      paint: {
        "circle-color": CLUSTER_UI.GLOW, // alpha is in the color itself
        "circle-radius": [
          "step",
          ["get", "point_count"],
          22, // 0–9
          10,
          28, // 10–24
          25,
          34, // 25+
        ],
        "circle-pitch-scale": "viewport",
      },
    });
  }

  // 2) Core disk (white) with dark stroke
  if (!map.getLayer(`${clusterSourceId}-clusters-core`)) {
    map.addLayer({
      id: `${clusterSourceId}-clusters-core`,
      type: "circle",
      source: clusterSourceId,
      layout: { visibility: initiallyVisible ? "visible" : "none" },
      filter: ["has", "point_count"],
      paint: {
        "circle-color": CLUSTER_UI.CORE,
        "circle-radius": ["step", ["get", "point_count"], 12, 10, 14, 25, 16],
        "circle-stroke-color": CLUSTER_UI.STROKE,
        "circle-stroke-width": 2,
        "circle-pitch-scale": "viewport",
      },
    });
  }

  // 3) Thin blue ring (no fill)
  if (!map.getLayer(`${clusterSourceId}-clusters-ring`)) {
    map.addLayer({
      id: `${clusterSourceId}-clusters-ring`,
      type: "circle",
      source: clusterSourceId,
      layout: { visibility: initiallyVisible ? "visible" : "none" },
      filter: ["has", "point_count"],
      paint: {
        "circle-color": "rgba(0,0,0,0)", // transparent fill
        "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 25, 22],
        "circle-stroke-color": CLUSTER_UI.RING,
        "circle-stroke-width": 2,
        "circle-pitch-scale": "viewport",
      },
    });
  }

  // Count label (dark text with soft white halo)
  if (!map.getLayer(countLayerId)) {
    map.addLayer({
      id: countLayerId,
      type: "symbol",
      source: clusterSourceId,
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["to-string", ["get", "point_count"]],
        "text-font": ["Open Sans Bold", "Arial Unicode MS Regular"],
        "text-size": 12,
        visibility: initiallyVisible ? "visible" : "none",
      },
      paint: {
        "text-color": CLUSTER_UI.STROKE,
        "text-halo-color": CLUSTER_UI.HALO,
        "text-halo-width": 1.6,
        "text-halo-blur": 0.2,
      },
    });
  }

  if (!map.getLayer(symbolLayerId)) {
    map.addLayer({
      id: symbolLayerId,
      type: "symbol",
      source: clusterSourceId,
      filter: ["!", ["has", "point_count"]],
      layout: {
        "icon-image": ["get", "__img"],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-anchor": "bottom",
        // default sizes, will be replaced dynamically by highlightCategoryPlace()
        "icon-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          10, 2,
          14, 2.5,
          16, 3,
        ],
        "text-field": ["coalesce", ["get", "title"], ["get", "Name"], ""],
        "text-size": 11,
        "text-anchor": "top",
        "text-offset": [0, 1.0],
        "text-optional": true,
        visibility: initiallyVisible ? "visible" : "none",
      },
      paint: {
        "text-color": "#1f2937",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.2,
      },
    });
  }

  const selectedHaloId = `${clusterSourceId}-selected-halo`;
  if (!map.getLayer(selectedHaloId)) {
    map.addLayer(
      {
        id: selectedHaloId,
        type: "circle",
        source: clusterSourceId,
        // only show real points (not clusters) and initially match nothing ("")
        filter: [
          "all",
          ["!", ["has", "point_count"]],
          ["==", ["get", "id"], ""],
        ],
        layout: { visibility: initiallyVisible ? "visible" : "none" },
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            10,
            10,
            14,
            14,
            16,
            18,
          ],
          "circle-color": "rgba(59, 130, 246, 0.18)", // blue-ish glow
          "circle-stroke-color": "rgba(59, 130, 246, 0.55)",
          "circle-stroke-width": 1.5,
          "circle-pitch-scale": "viewport",
        },
      },
      symbolLayerId, // put halo right under symbols
    );
  }

  // clicks (unchanged) …
  map.on("click", clusterLayerId, (e) => {
    const features = map.queryRenderedFeatures(e.point, {
      layers: [clusterLayerId],
    });
    const clusterId = features[0]?.properties?.cluster_id;
    const src = map.getSource(clusterSourceId) as mapboxgl.GeoJSONSource;
    if (!src || clusterId == null) return;
    src.getClusterExpansionZoom(clusterId, (err, zoom) => {
      if (err || zoom == null) return;
      const [lng, lat] = (features[0].geometry as any).coordinates as [
        number,
        number,
      ];
      map.easeTo({ center: [lng, lat], zoom });
    });
  });

  map.on("click", symbolLayerId, (e) => {
    const f = e.features?.[0];
    if (!f || f.geometry.type !== "Point") return;
    const coords = (f.geometry as any).coordinates as [number, number];
    const p = (f.properties || {}) as Record<string, any>;
    const title = (p["title"] as string) || (p["Name"] as string) || "Untitled";
    const id = p["id"] || p["docId"] || p["placeId"];
    if (typeof id !== "string") return;

    const listing = categoryId === "business" && typeof p.businessListing === "string"
      ? JSON.parse(p.businessListing)
      : undefined;
    selectPlace({
      id,
      lng: coords[0],
      lat: coords[1],
      title,
      type: categoryId === "business" ? "business" : "place",
      listing,
    });
    map.easeTo({ center: coords, zoom: Math.max(map.getZoom(), 15) });
  });

  map.on(
    "mouseenter",
    clusterLayerId,
    () => (map.getCanvas().style.cursor = "pointer"),
  );
  map.on(
    "mouseenter",
    symbolLayerId,
    () => (map.getCanvas().style.cursor = "pointer"),
  );
  map.on(
    "mouseleave",
    clusterLayerId,
    () => (map.getCanvas().style.cursor = ""),
  );
  map.on(
    "mouseleave",
    symbolLayerId,
    () => (map.getCanvas().style.cursor = ""),
  );
}

// ---------------------- main entry (ICONS ONLY) ----------------------
export async function addDbCategoryPointsLayer(
  map: Map,
  categoryId: string,
  prefix: string,
  opts: CategoryLayerOptions = {},
) {
    const { fc } = await getPlacesFeatures(categoryId);
    if (fc.features.length === 0) return;

    // annotate icon + category (in-memory only)
    for (const f of fc.features) {
      (f.properties as any).__icon = iconForCategory(categoryId);
      (f.properties as any).categoryId = categoryId;
    }

    const sourceId = `${prefix}all-sites`;
    const circleLayerId = `${sourceId}-points`; // legacy circle id (we will remove)

    // keep source for compatibility (not used by icons), optional
    addOrSetSource(map, sourceId, fc);

    // REMOVE any existing small circle layer for this source
    removeLayerIfExists(map, circleLayerId);

    // add clustered MAKI icons
    await addClusterLayers(
      map,
      sourceId,
      fc as GeoJSON.FeatureCollection,
      undefined,
      categoryId,
      opts,
    );
}

export async function addBusinessListingsLayer(
  map: Map,
  opts: CategoryLayerOptions = {},
) {
  const listings = (await listBusinessListings({
    status: "published",
    verified: true,
  })) as BusinessListingWithVerification[];
  const features = listings
    .map(businessListingToFeature)
    .filter((feature): feature is NonNullable<typeof feature> => feature !== null);

  if (!features.length) return;
  await addClusterLayers(
    map,
    "business-sites",
    { type: "FeatureCollection", features },
    undefined,
    "business",
    opts,
  );
}

// PUT THIS NEAR THE BOTTOM OF categoryPoints.ts (export it):
function getSymbolHaloIds(map: Map) {
  if (!map.isStyleLoaded()) {
    return { symbols: [] as string[], halos: [] as string[] };
  }

  let style: ReturnType<Map["getStyle"]>;
  try {
    style = map.getStyle();
  } catch {
    return { symbols: [] as string[], halos: [] as string[] };
  }

  if (!style?.layers) return { symbols: [] as string[], halos: [] as string[] };

  // match the layers we create in addClusterLayers()
  const ids = style.layers.map((l) => l.id);
  const symbols = ids.filter(
    (id) => id?.includes("-clustered-") && id?.endsWith("-symbols"),
  ) as string[];
  const halos = ids.filter(
    (id) => id?.includes("-clustered-") && id?.endsWith("-selected-halo"),
  ) as string[];
  return { symbols, halos };
}

export function highlightCategoryPlace(
  map: Map,
  _categoryId: string,
  placeId: string | null,
) {
  // Try to apply immediately; if nothing matched, retry a few times on the next frames.
  let attempts = 0;
  const maxAttempts = 8; // ~8 frames (~130ms on 60fps); bump if you want

  const apply = () => {
    const { symbols, halos } = getSymbolHaloIds(map);

    // Set halo filter for the selected feature
    let touched = 0;
    for (const haloId of halos) {
      if (!map.getLayer(haloId)) continue;
      map.setFilter(haloId, [
        "all",
        ["!", ["has", "point_count"]],
        ["==", ["get", "id"], placeId ?? ""],
      ] as any);
      touched++;
    }

    // Bump icon size for the selected feature
    const sizeExpr = [
      "interpolate",
      ["linear"],
      ["zoom"],
      10,
      ["case", ["==", ["get", "id"], placeId ?? ""], 1.3, 0.9],
      14,
      ["case", ["==", ["get", "id"], placeId ?? ""], 1.6, 1.1],
      16,
      ["case", ["==", ["get", "id"], placeId ?? ""], 1.8, 1.25],
    ];
    for (const symId of symbols) {
      if (!map.getLayer(symId)) continue;
      map.setLayoutProperty(symId, "icon-size", sizeExpr as any);
      touched++;
    }

    if (touched === 0 && attempts < maxAttempts) {
      attempts++;
      requestAnimationFrame(apply); // layers might not be in the style yet; try again next frame
    }
  };

  apply();
}

let _bounceRAF: number | null = null;

export function startBounceSelected(
  map: Map,
  _categoryId: string,
  placeId: string | null,
) {
  stopBounceSelected(map); // cancel any previous loop

  const t0 = performance.now();

  const tick = (t: number) => {
    const phase = (t - t0) / 1000;
    const bounce = Math.sin(phase * 2 * Math.PI); // ~1Hz
    const liftPx = -3 * Math.abs(bounce);
    const scale = 1.3 + 0.12 * Math.abs(bounce);
    const haloScale = 1 + 0.25 * Math.abs(bounce);

    // ⬇️ Re-scan the style *each frame* so late-added competition layers get included
    const { symbols, halos } = getSymbolHaloIds(map);

    const sizeExpr = [
      "interpolate",
      ["linear"],
      ["zoom"],
      10,
      ["case", ["==", ["get", "id"], placeId ?? ""], scale, 0.9],
      14,
      ["case", ["==", ["get", "id"], placeId ?? ""], scale + 0.2, 1.1],
      16,
      ["case", ["==", ["get", "id"], placeId ?? ""], scale + 0.35, 1.25],
    ];
    const offsetExpr = [
      "case",
      ["==", ["get", "id"], placeId ?? ""],
      ["literal", [0, liftPx]],
      ["literal", [0, 0]],
    ];

    for (const id of symbols) {
      if (!map.getLayer(id)) continue;
      map.setLayoutProperty(id, "icon-size", sizeExpr as any);
      map.setLayoutProperty(id, "icon-offset", offsetExpr as any);
    }

    for (const id of halos) {
      if (!map.getLayer(id)) continue;
      map.setPaintProperty(id, "circle-radius", [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        10 * haloScale,
        14,
        14 * haloScale,
        16,
        18 * haloScale,
      ] as any);
    }

    _bounceRAF = requestAnimationFrame(tick);
  };

  _bounceRAF = requestAnimationFrame(tick);
}

export function stopBounceSelected(map?: Map) {
  if (_bounceRAF) cancelAnimationFrame(_bounceRAF);
  _bounceRAF = null;

  if (!map) return;
  const { symbols } = getSymbolHaloIds(map);
  for (const id of symbols) {
    if (map.getLayer(id))
      map.setLayoutProperty(id, "icon-offset", [0, 0] as any);
  }
}
