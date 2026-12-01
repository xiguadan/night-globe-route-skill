import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import * as THREE from "three";
import { z } from "zod";
import routeData from "../route.json";

export const stopSchema = z.object({
  name: z.string(),
  en: z.string(),
  lng: z.number(),
  lat: z.number(),
  tag: z.string(),
  holdSec: z.number().default(2.0),
  arcBias: z.number().default(0.1),
  labelOffset: z.tuple([z.number(), z.number()]).optional(),
});

export const THEME_PRESETS = {
  "rose-gold": {
    accentColor: "#FF8FAB",
    goldColor: "#FFE0A3",
    atmoA: "#3b82f6",
    atmoB: "#a855f7",
  },
  "aurora-purple": {
    accentColor: "#C084FC",
    goldColor: "#93C5FD",
    atmoA: "#6366f1",
    atmoB: "#c084fc",
  },
  "ocean-cyan": {
    accentColor: "#38BDF8",
    goldColor: "#BAE6FD",
    atmoA: "#0284c7",
    atmoB: "#38bdf8",
  },
  champagne: {
    accentColor: "#F59E0B",
    goldColor: "#FEF3C7",
    atmoA: "#1e40af",
    atmoB: "#d97706",
  },
  crimson: {
    accentColor: "#FB7185",
    goldColor: "#FDBA74",
    atmoA: "#4f46e5",
    atmoB: "#e11d48",
  },
} as const;

export const themeNameSchema = z.enum([
  "rose-gold",
  "aurora-purple",
  "ocean-cyan",
  "champagne",
  "crimson",
]);

export const nightGlobeSchema = z.object({
  title: z.string(),
  subtitle: z.string(),
  theme: themeNameSchema.optional(),
  accentColor: z.string().optional(),
  goldColor: z.string().optional(),
  stops: z.array(stopSchema),
});

export type NightGlobeProps = z.infer<typeof nightGlobeSchema>;

export const defaultNightGlobeProps: NightGlobeProps = routeData as NightGlobeProps;

export const calculateNightGlobeMetadata = ({ props }: { props: NightGlobeProps }) => {
  const totalSec = props.stops.reduce((s, b) => s + b.holdSec, 0);
  return {
    durationInFrames: Math.round(totalSec * 30),
  };
};

const W = 1080;
const H = 1920;
const GLOBE_R = 100;

// Convert lat/lng (degrees) to Three.js sphere coordinates matching standard equirectangular UV
function latLngToVec3(lat: number, lng: number, radius = GLOBE_R): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  const x = -radius * Math.sin(phi) * Math.cos(theta);
  const y = radius * Math.cos(phi);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  return new THREE.Vector3(x, y, z);
}

// Convert unit sphere vector back to lat/lng degrees
function vec3ToLatLng(v: THREE.Vector3): { lat: number; lng: number } {
  const n = v.clone().normalize();
  const lat = 90 - (Math.acos(Math.max(-1, Math.min(1, n.y))) * 180) / Math.PI;
  const theta = Math.atan2(n.z, -n.x);
  let lng = (theta * 180) / Math.PI - 180;
  if (lng < -180) lng += 360;
  if (lng > 180) lng -= 360;
  return { lat, lng };
}

// Spherical linear interpolation between two lat/lng points (handles antimeridian / global flights cleanly)
function slerpLatLng(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  t: number
): { lat: number; lng: number } {
  const v0 = latLngToVec3(lat1, lng1, 1).normalize();
  const v1 = latLngToVec3(lat2, lng2, 1).normalize();
  const dot = Math.max(-1, Math.min(1, v0.dot(v1)));
  if (dot > 0.9999) return { lat: lat2, lng: lng2 };
  const omega = Math.acos(dot);
  const sinO = Math.sin(omega);
  const w0 = Math.sin((1 - t) * omega) / sinO;
  const w1 = Math.sin(t * omega) / sinO;
  const dir = new THREE.Vector3().addScaledVector(v0, w0).addScaledVector(v1, w1).normalize();
  return vec3ToLatLng(dir);
}

// Haversine great-circle distance in km
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// Smooth cosine/quintic easing for ultra-soft transitions
function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

// Build a smooth 3D elevated spherical arc between two lat/lng points
function build3DArcCurve(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  arcBias: number
): THREE.CatmullRomCurve3 {
  const p0 = latLngToVec3(fromLat, fromLng, 1).normalize();
  const p1 = latLngToVec3(toLat, toLng, 1).normalize();
  const angle = Math.acos(Math.max(-1, Math.min(1, p0.dot(p1))));
  const sideAxis = new THREE.Vector3().crossVectors(p0, p1).normalize();

  // Gentle altitude proportional to flight distance (scales gracefully for transoceanic flights)
  const maxAlt = Math.max(5.5, Math.min(28, angle * 34));
  const numPts = 72;
  const pts: THREE.Vector3[] = [];

  for (let i = 0; i <= numPts; i++) {
    const t = i / numPts;
    // Spherical linear interpolation
    const sinA = Math.sin(angle) || 1e-5;
    const w0 = Math.sin((1 - t) * angle) / sinA;
    const w1 = Math.sin(t * angle) / sinA;
    const dir = new THREE.Vector3()
      .addScaledVector(p0, w0)
      .addScaledVector(p1, w1)
      .normalize();

    // Subtle lateral bend so round trips separate gracefully in 3D
    const lateral = Math.sin(Math.PI * t) * arcBias * angle * 0.42;
    if (sideAxis.lengthSq() > 0.001) {
      dir.addScaledVector(sideAxis, lateral).normalize();
    }

    const r = GLOBE_R + 0.35 + Math.sin(Math.PI * t) * maxAlt;
    pts.push(dir.multiplyScalar(r));
  }

  return new THREE.CatmullRomCurve3(pts);
}

// Deterministic pseudo-random for starfield (frame-deterministic)
function seededRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

interface ProjectedLabel {
  name: string;
  en: string;
  x: number;
  y: number;
  visible: boolean;
  opacity: number;
  isActive: boolean;
  offset: [number, number];
}

interface SegmentBuild {
  coreMesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  curve: THREE.CatmullRomCurve3;
  totalIndices: number;
  glowIndices: number;
}

export const NightGlobe: React.FC<NightGlobeProps> = ({
  title,
  subtitle,
  theme = "rose-gold",
  accentColor: accentOverride,
  goldColor: goldOverride,
  stops,
}) => {
  const preset = THEME_PRESETS[theme] ?? THEME_PRESETS["rose-gold"];
  const accentColor = accentOverride || preset.accentColor;
  const goldColor = goldOverride || preset.goldColor;
  const atmoA = preset.atmoA;
  const atmoB = preset.atmoB;
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [handle] = useState(() => delayRender("Loading 3D Night Globe textures"));
  const [ready, setReady] = useState(false);

  // Precompute beat timeline & distances
  const timeline = useMemo(() => {
    let cursor = 0;
    let totalKm = 0;
    return stops.map((s, i) => {
      const holdFrames = Math.round(s.holdSec * fps);
      const startFrame = cursor;
      const endFrame = cursor + holdFrames;
      cursor = endFrame;

      const prev = i > 0 ? stops[i - 1] : null;
      const segKm = prev ? haversineKm(prev.lat, prev.lng, s.lat, s.lng) : 0;
      const kmBefore = totalKm;
      totalKm += segKm;

      return {
        ...s,
        index: i,
        startFrame,
        endFrame,
        holdFrames,
        segKm,
        kmBefore,
        kmAfter: totalKm,
      };
    });
  }, [stops, fps]);

  // Unique city positions for clean non-overlapping pins + global auto-framing center/span
  const { uniqueCities, globalCenter, finaleDist, isWorldSpan } = useMemo(() => {
    const map = new Map<
      string,
      { name: string; en: string; lat: number; lng: number; firstRevealFrame: number; offset: [number, number] }
    >();
    const sumVec = new THREE.Vector3();
    const unitVecs: THREE.Vector3[] = [];

    timeline.forEach((b, i) => {
      if (!map.has(b.name)) {
        const reveal = i === 0 ? 0 : b.startFrame + Math.round(b.holdFrames * 0.52);
        map.set(b.name, {
          name: b.name,
          en: b.en,
          lat: b.lat,
          lng: b.lng,
          firstRevealFrame: reveal,
          offset: b.labelOffset ?? [0, -40],
        });
        const v = latLngToVec3(b.lat, b.lng, 1).normalize();
        sumVec.add(v);
        unitVecs.push(v);
      }
    });

    const center =
      sumVec.lengthSq() > 1e-4
        ? vec3ToLatLng(sumVec.normalize())
        : { lat: timeline[0]?.lat ?? 35, lng: timeline[0]?.lng ?? 120 };

    // Compute maximum angular spread from center so ANY global route (Asia, Europe, Americas, World Tour) frames cleanly
    const centerVec = latLngToVec3(center.lat, center.lng, 1).normalize();
    let maxAngleDeg = 12;
    unitVecs.forEach((v) => {
      const ang = (Math.acos(Math.max(-1, Math.min(1, centerVec.dot(v)))) * 180) / Math.PI;
      if (ang > maxAngleDeg) maxAngleDeg = ang;
    });
    // Map angular spread smoothly to camera distance (305 for regional, up to 395 for full world tour)
    const dist = Math.min(395, Math.max(305, 255 + maxAngleDeg * 2.2));
    const isWorldSpan = maxAngleDeg > 85;

    return {
      uniqueCities: Array.from(map.values()),
      globalCenter: center,
      finaleDist: dist,
      isWorldSpan,
    };
  }, [timeline]);

  // Three.js scene refs
  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    segments: SegmentBuild[];
    leadDot: THREE.Group;
    pinMeshes: Array<{ name: string; group: THREE.Group; ring: THREE.Mesh; pos: THREE.Vector3 }>;
    stars: THREE.Points;
  } | null>(null);

  // Initialize Three.js scene & load local NASA textures once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    renderer.setSize(W, H, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#030612");

    const camera = new THREE.PerspectiveCamera(34, W / H, 1, 2000);

    // Soft ambient + cool rim lighting for subtle 3D sphericity
    const ambient = new THREE.AmbientLight("#6b85b8", 0.55);
    scene.add(ambient);

    const rimLight = new THREE.DirectionalLight("#a5c4ff", 1.15);
    rimLight.position.set(180, 140, 220);
    scene.add(rimLight);

    const backRim = new THREE.DirectionalLight("#c084fc", 0.45);
    backRim.position.set(-200, -100, -150);
    scene.add(backRim);

    // Subtle deep-space starfield
    const starCount = 1200;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 420 + seededRand(i * 3 + 1) * 380;
      const theta = seededRand(i * 3 + 2) * Math.PI * 2;
      const phi = Math.acos(2 * seededRand(i * 3 + 3) - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const tint = seededRand(i * 7 + 5);
      const col = new THREE.Color().setHSL(0.58 + tint * 0.14, 0.35, 0.72 + tint * 0.25);
      starColors[i * 3] = col.r;
      starColors[i * 3 + 1] = col.g;
      starColors[i * 3 + 2] = col.b;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starColors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 1.9,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      sizeAttenuation: true,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Load local NASA night texture & topology bump map
    const loader = new THREE.TextureLoader();
    const loadTex = (url: string) =>
      new Promise<THREE.Texture>((resolve, reject) => {
        loader.load(url, resolve, undefined, reject);
      });

    Promise.all([
      loadTex(staticFile("textures/earth-night.jpg")),
      loadTex(staticFile("textures/earth-topology.png")),
    ])
      .then(([nightTex, bumpTex]) => {
        nightTex.colorSpace = THREE.SRGBColorSpace;
        nightTex.anisotropy = 8;

        // 1. Main Night Earth Sphere
        const globeGeo = new THREE.SphereGeometry(GLOBE_R, 112, 80);
        const globeMat = new THREE.MeshPhongMaterial({
          map: nightTex,
          emissiveMap: nightTex,
          emissive: new THREE.Color("#ffd89b"),
          emissiveIntensity: 0.92,
          bumpMap: bumpTex,
          bumpScale: 1.4,
          specular: new THREE.Color("#1e3a5f"),
          shininess: 14,
        });
        const globeMesh = new THREE.Mesh(globeGeo, globeMat);
        scene.add(globeMesh);

        // 2. Inner Fresnel Soft Rim Shader (gives cinematic blue-violet atmosphere on horizon)
        const innerAtmoGeo = new THREE.SphereGeometry(GLOBE_R * 1.006, 96, 64);
        const innerAtmoMat = new THREE.ShaderMaterial({
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          uniforms: {
            glowColor: { value: new THREE.Color("#6aa6ff") },
          },
          vertexShader: `
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
              vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
              vNormal = normalize(normalMatrix * normal);
              vViewDir = normalize(-mvPosition.xyz);
              gl_Position = projectionMatrix * mvPosition;
            }
          `,
          fragmentShader: `
            uniform vec3 glowColor;
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
              float fresnel = pow(1.0 - max(dot(vNormal, vViewDir), 0.0), 3.6);
              gl_FragColor = vec4(glowColor, fresnel * 0.72);
            }
          `,
        });
        scene.add(new THREE.Mesh(innerAtmoGeo, innerAtmoMat));

        // 3. Outer Soft Atmospheric Halo (BackSide)
        const outerAtmoGeo = new THREE.SphereGeometry(GLOBE_R * 1.13, 96, 64);
        const outerAtmoMat = new THREE.ShaderMaterial({
          transparent: true,
          side: THREE.BackSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          uniforms: {
            colorA: { value: new THREE.Color(atmoA) },
            colorB: { value: new THREE.Color(atmoB) },
          },
          vertexShader: `
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
              vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
              vNormal = normalize(normalMatrix * normal);
              vViewDir = normalize(-mvPosition.xyz);
              gl_Position = projectionMatrix * mvPosition;
            }
          `,
          fragmentShader: `
            uniform vec3 colorA;
            uniform vec3 colorB;
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
              float intensity = pow(0.62 - dot(vNormal, vViewDir), 4.2);
              vec3 col = mix(colorA, colorB, 0.35);
              gl_FragColor = vec4(col, clamp(intensity, 0.0, 1.0) * 0.78);
            }
          `,
        });
        scene.add(new THREE.Mesh(outerAtmoGeo, outerAtmoMat));

        // 4. Build 3D Glowing Flight Arcs
        const cStart = new THREE.Color(goldColor);
        const cEnd = new THREE.Color(accentColor);
        const segments: SegmentBuild[] = [];

        for (let i = 1; i < timeline.length; i++) {
          const prev = timeline[i - 1];
          const cur = timeline[i];
          const curve = build3DArcCurve(prev.lat, prev.lng, cur.lat, cur.lng, cur.arcBias);

          const tubularSegs = 96;
          const radialSegs = 8;

          // Core fine luminous silk beam
          const coreGeo = new THREE.TubeGeometry(curve, tubularSegs, 0.13, radialSegs, false);
          const posAttr = coreGeo.attributes.position;
          const colors = new Float32Array(posAttr.count * 3);
          for (let v = 0; v < posAttr.count; v++) {
            const t = Math.floor(v / (radialSegs + 1)) / tubularSegs;
            const col = cStart.clone().lerp(cEnd, t);
            colors[v * 3] = col.r;
            colors[v * 3 + 1] = col.g;
            colors[v * 3 + 2] = col.b;
          }
          coreGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
          const coreMat = new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.92,
          });
          const coreMesh = new THREE.Mesh(coreGeo, coreMat);
          coreGeo.setDrawRange(0, 0);
          scene.add(coreMesh);

          // Delicate outer additive glow aura
          const glowGeo = new THREE.TubeGeometry(curve, tubularSegs, 0.42, radialSegs, false);
          const glowMat = new THREE.MeshBasicMaterial({
            color: accentColor,
            transparent: true,
            opacity: 0.22,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const glowMesh = new THREE.Mesh(glowGeo, glowMat);
          glowGeo.setDrawRange(0, 0);
          scene.add(glowMesh);

          segments.push({
            coreMesh,
            glowMesh,
            curve,
            totalIndices: coreGeo.index ? coreGeo.index.count : 0,
            glowIndices: glowGeo.index ? glowGeo.index.count : 0,
          });
        }

        // 5. Leading Luminous Comet Dot (delicate starlight)
        const leadDot = new THREE.Group();
        const dotCore = new THREE.Mesh(
          new THREE.SphereGeometry(0.45, 16, 16),
          new THREE.MeshBasicMaterial({ color: "#FFFFFF" })
        );
        const dotHalo = new THREE.Mesh(
          new THREE.SphereGeometry(1.25, 16, 16),
          new THREE.MeshBasicMaterial({
            color: accentColor,
            transparent: true,
            opacity: 0.42,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        leadDot.add(dotCore);
        leadDot.add(dotHalo);
        leadDot.visible = false;
        scene.add(leadDot);

        // 6. City Surface Glow Pins (fine jewelry-like light dots)
        const pinMeshes = uniqueCities.map((city) => {
          const group = new THREE.Group();
          const pos = latLngToVec3(city.lat, city.lng, GLOBE_R + 0.25);
          group.position.copy(pos);
          group.lookAt(pos.clone().multiplyScalar(2));

          const centerDot = new THREE.Mesh(
            new THREE.CircleGeometry(0.48, 24),
            new THREE.MeshBasicMaterial({
              color: "#FFF6E5",
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.96,
            })
          );
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.85, 1.12, 32),
            new THREE.MeshBasicMaterial({
              color: accentColor,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.68,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            })
          );
          group.add(centerDot);
          group.add(ring);
          group.visible = false;
          scene.add(group);
          return { name: city.name, group, ring, pos };
        });

        threeRef.current = {
          renderer,
          scene,
          camera,
          segments,
          leadDot,
          pinMeshes,
          stars,
        };
        setReady(true);
        continueRender(handle);
      })
      .catch((err) => {
        console.error("Failed to load textures:", err);
        continueRender(handle);
      });

    return () => {
      renderer.dispose();
    };
  }, [accentColor, goldColor, atmoA, atmoB, handle, timeline, uniqueCities]);

  // Active beat index & live distance
  const activeIdx = useMemo(() => {
    const idx = timeline.findIndex((b) => frame >= b.startFrame && frame < b.endFrame);
    return idx === -1 ? timeline.length - 1 : idx;
  }, [timeline, frame]);

  const currentBeat = timeline[activeIdx];
  const prevBeat = activeIdx > 0 ? timeline[activeIdx - 1] : null;

  const currentKm = useMemo(() => {
    if (activeIdx === 0) return 0;
    const local = frame - currentBeat.startFrame;
    const drawFrames = Math.max(12, Math.round(currentBeat.holdFrames * 0.65));
    const p = easeInOutSine(local / drawFrames);
    return Math.round(currentBeat.kmBefore + currentBeat.segKm * p);
  }, [activeIdx, currentBeat, frame]);

  // Pure deterministic global camera pose (true spherical slerp) + synchronous 2D label projection
  const { camPos, lookTarget, labels } = useMemo(() => {
    const isLast = activeIdx === timeline.length - 1;
    const localF = frame - currentBeat.startFrame;

    const fromLat = prevBeat ? prevBeat.lat : currentBeat.lat;
    const fromLng = prevBeat ? prevBeat.lng : currentBeat.lng;
    // Finale automatically centers on spherical centroid (or final destination + graceful orbit for full world tours)
    const targetLat = isLast ? (isWorldSpan ? 22.0 : globalCenter.lat - 3.5) : currentBeat.lat;
    const targetLng = isLast ? (isWorldSpan ? currentBeat.lng - 25 : globalCenter.lng) : currentBeat.lng;

    const moveDur = isLast
      ? Math.round(currentBeat.holdFrames * 0.78)
      : Math.round(currentBeat.holdFrames * 0.72);
    const camT = activeIdx === 0 ? 1 : easeInOutCubic(localF / Math.max(1, moveDur));

    const { lat: curLat, lng: curLng } = slerpLatLng(fromLat, fromLng, targetLat, targetLng, camT);

    // Distance adapts smoothly to flight segment length & global finale spread
    const segAngleBoost = prevBeat
      ? Math.min(115, (currentBeat.segKm / 1000) * 11)
      : 0;
    const startDist = 238;
    const baseDist = isLast
      ? startDist + easeInOutSine(camT) * (finaleDist - startDist)
      : startDist;
    const flightLift = !isLast && activeIdx > 0 ? Math.sin(Math.PI * camT) * (20 + segAngleBoost) : 0;
    // For world tours, glide smoothly across longitudes on the finale to showcase the full glowing globe
    const finaleDriftLng = isLast
      ? easeInOutSine(localF / currentBeat.holdFrames) * (isWorldSpan ? 42 : 4.5)
      : 0;
    const camDist = baseDist + flightLift;

    const tiltLatOffset = isLast ? (isWorldSpan ? -6.0 : -10.0) : -8.0;
    const pos = latLngToVec3(curLat + tiltLatOffset, curLng + finaleDriftLng, camDist);
    const target = latLngToVec3(
      curLat + (isLast ? (isWorldSpan ? 0 : 3.8) : 2.0),
      curLng + finaleDriftLng * 0.35,
      isLast && isWorldSpan ? 0 : GLOBE_R * 0.78
    );

    // Sync projection camera for frame-exact HTML labels
    const projCam = new THREE.PerspectiveCamera(34, W / H, 1, 2000);
    projCam.position.copy(pos);
    projCam.up.set(0, 1, 0);
    projCam.lookAt(target);
    projCam.updateMatrixWorld();

    const projected: ProjectedLabel[] = uniqueCities.map((city) => {
      const elapsed = frame - city.firstRevealFrame;
      if (elapsed < 0) {
        return {
          name: city.name,
          en: city.en,
          x: 0,
          y: 0,
          visible: false,
          opacity: 0,
          isActive: false,
          offset: city.offset,
        };
      }
      const fade = easeInOutSine(elapsed / 16);
      const isActiveCity = currentBeat.name === city.name;
      const worldPos = latLngToVec3(city.lat, city.lng, GLOBE_R + 0.35);
      const ndc = worldPos.clone().project(projCam);
      const sx = (ndc.x * 0.5 + 0.5) * W;
      const sy = (-ndc.y * 0.5 + 0.5) * H;
      const toCam = pos.clone().sub(worldPos).normalize();
      const surfNorm = worldPos.clone().normalize();
      const frontVisible = surfNorm.dot(toCam) > 0.14 && ndc.z < 1;

      // Softly fade out city labels when they drift into top title or bottom HUD safe zones
      const topFade = Math.max(0, Math.min(1, (sy - 260) / 80));
      const botFade = Math.max(0, Math.min(1, (1530 - sy) / 90));
      const safeFade = isActiveCity ? 1 : topFade * botFade;

      return {
        name: city.name,
        en: city.en,
        x: sx,
        y: sy,
        visible: frontVisible && safeFade > 0.02,
        opacity: fade * safeFade * (isActiveCity || isLast ? 1 : 0.76),
        isActive: isActiveCity,
        offset: city.offset,
      };
    });

    return { camPos: pos, lookTarget: target, labels: projected };
  }, [activeIdx, currentBeat, prevBeat, timeline.length, frame, uniqueCities, globalCenter, finaleDist, isWorldSpan]);

  // Per-frame 3D animation & WebGL render (ultra-smooth 30fps)
  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || !ready) return;

    const { renderer, scene, camera, segments, leadDot, pinMeshes, stars } = ctx;
    const isLast = activeIdx === timeline.length - 1;

    camera.position.copy(camPos);
    camera.up.set(0, 1, 0);
    camera.lookAt(lookTarget);

    // Subtle starfield parallax
    stars.rotation.y = frame * 0.00025;

    // 2. Update 3D glowing arcs smoothly
    let leadVisible = false;
    segments.forEach((seg, sIdx) => {
      const beat = timeline[sIdx + 1];
      if (frame < beat.startFrame) {
        seg.coreMesh.geometry.setDrawRange(0, 0);
        seg.glowMesh.geometry.setDrawRange(0, 0);
        return;
      }

      const segLocal = frame - beat.startFrame;
      const drawDur = Math.max(12, Math.round(beat.holdFrames * 0.65));
      const p = easeInOutSine(segLocal / drawDur);

      const coreCount = Math.floor((seg.totalIndices * p) / 3) * 3;
      const glowCount = Math.floor((seg.glowIndices * p) / 3) * 3;
      seg.coreMesh.geometry.setDrawRange(0, coreCount);
      seg.glowMesh.geometry.setDrawRange(0, glowCount);

      const isCurrentSeg = sIdx + 1 === activeIdx;
      const coreMat = seg.coreMesh.material as THREE.MeshBasicMaterial;
      const glowMat = seg.glowMesh.material as THREE.MeshBasicMaterial;
      coreMat.opacity = isCurrentSeg || isLast ? 0.94 : 0.62;
      glowMat.opacity = isCurrentSeg || isLast ? 0.24 : 0.11;

      if (isCurrentSeg && p > 0.01 && p < 0.992) {
        const headPos = seg.curve.getPoint(p);
        leadDot.position.copy(headPos);
        const pulse = 1 + 0.18 * Math.sin(frame * 0.35);
        leadDot.scale.setScalar(pulse);
        leadVisible = true;
      }
    });
    leadDot.visible = leadVisible;

    // 3. Update surface pins
    pinMeshes.forEach((pm) => {
      const city = uniqueCities.find((c) => c.name === pm.name)!;
      const elapsed = frame - city.firstRevealFrame;
      if (elapsed < 0) {
        pm.group.visible = false;
        return;
      }

      const fade = easeInOutSine(elapsed / 16);
      pm.group.visible = true;
      const isActiveCity = currentBeat.name === city.name;
      const ringScale = isActiveCity ? 1 + 0.45 * (0.5 + 0.5 * Math.sin(frame * 0.18)) : 0.82;
      pm.ring.scale.setScalar(ringScale * fade);
      (pm.ring.material as THREE.MeshBasicMaterial).opacity = (isActiveCity ? 0.72 : 0.3) * fade;
    });

    renderer.render(scene, camera);
  }, [frame, ready, activeIdx, currentBeat, timeline, uniqueCities, camPos, lookTarget]);

  const serifZh = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif CN", Georgia, serif';
  const serifEn = '"Didot", "Bodoni 72", "Baskerville", "Times New Roman", Georgia, serif';
  const sansClean = '"Avenir Next", "Helvetica Neue", "PingFang SC", sans-serif';

  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#030612",
        fontFamily: serifZh,
        color: "#F8FAFC",
        overflow: "hidden",
      }}
    >
      {/* 3D WebGL Canvas */}
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        style={{ position: "absolute", inset: 0, width: W, height: H }}
      />

      {/* Soft cinematic top & bottom vignettes (no harsh boxes!) */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(180deg, rgba(3,6,18,0.72) 0%, rgba(3,6,18,0) 22%, rgba(3,6,18,0) 76%, rgba(3,6,18,0.84) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Floating Minimalist City Labels (projected from 3D globe) */}
      {labels.map((lb) => {
        if (!lb.visible) return null;
        const [ox, oy] = lb.offset;

        return (
          <div
            key={`lbl-${lb.name}`}
            style={{
              position: "absolute",
              left: lb.x + ox,
              top: lb.y + oy,
              transform: "translate(-50%, -50%)",
              opacity: lb.opacity,
              pointerEvents: "none",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textShadow: "0 2px 14px rgba(0,0,0,0.92), 0 0 22px rgba(255, 143, 171, 0.3)",
            }}
          >
            <div
              style={{
                fontFamily: serifZh,
                fontSize: lb.isActive ? 30 : 24,
                fontWeight: lb.isActive ? 600 : 400,
                letterSpacing: 4,
                color: lb.isActive ? "#FFFFFF" : "rgba(241, 245, 249, 0.88)",
                lineHeight: 1.15,
              }}
            >
              {lb.name}
            </div>
            <div
              style={{
                fontFamily: serifEn,
                fontSize: 12,
                fontWeight: 400,
                letterSpacing: 3.2,
                color: lb.isActive ? accentColor : "rgba(255, 224, 163, 0.68)",
                marginTop: 2,
              }}
            >
              {lb.en}
            </div>
          </div>
        );
      })}

      {/* Editorial Top Title (refined serif elegance) */}
      <div
        style={{
          position: "absolute",
          top: 106,
          left: 64,
          right: 64,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          gap: 14,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            fontFamily: serifEn,
            fontSize: 20,
            fontWeight: 400,
            letterSpacing: 7,
            color: goldColor,
            opacity: 0.85,
            textShadow: "0 2px 12px rgba(0,0,0,0.8)",
          }}
        >
          {subtitle}
        </div>
        <div
          style={{
            fontFamily: serifZh,
            fontSize: 58,
            fontWeight: 400,
            letterSpacing: 8,
            color: "#FFFFFF",
            textShadow: "0 4px 28px rgba(0, 0, 0, 0.85)",
          }}
        >
          {title}
        </div>
        <div
          style={{
            width: 64,
            height: 1.5,
            borderRadius: 2,
            background: `linear-gradient(90deg, transparent, ${accentColor}, transparent)`,
            marginTop: 2,
          }}
        />
      </div>

      {/* Ultra-Clean Minimalist Bottom HUD (editorial serif + hairline progress) */}
      <div
        style={{
          position: "absolute",
          bottom: 148,
          left: 68,
          right: 68,
          display: "flex",
          flexDirection: "column",
          gap: 24,
          pointerEvents: "none",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div>
            <div
              style={{
                fontFamily: sansClean,
                fontSize: 19,
                letterSpacing: 5,
                color: accentColor,
                opacity: 0.9,
                fontWeight: 300,
              }}
            >
              {currentBeat.tag}
            </div>
            <div
              style={{
                fontFamily: serifZh,
                fontSize: 48,
                fontWeight: 400,
                letterSpacing: 5,
                marginTop: 6,
                display: "flex",
                alignItems: "center",
                gap: 18,
                textShadow: "0 4px 20px rgba(0,0,0,0.85)",
              }}
            >
              {prevBeat ? (
                <>
                  <span style={{ color: "rgba(255,255,255,0.68)", fontWeight: 300 }}>
                    {prevBeat.name}
                  </span>
                  <span style={{ fontFamily: serifEn, color: accentColor, fontSize: 28, opacity: 0.85 }}>
                    —
                  </span>
                  <span style={{ color: "#FFFFFF" }}>{currentBeat.name}</span>
                </>
              ) : (
                <span>{currentBeat.name}</span>
              )}
            </div>
          </div>

          <div style={{ textAlign: "right" }}>
            <div
              style={{
                fontFamily: serifEn,
                fontSize: 16,
                letterSpacing: 4,
                color: "rgba(226, 232, 240, 0.58)",
              }}
            >
              FLIGHT DISTANCE
            </div>
            <div
              style={{
                fontFamily: serifEn,
                fontSize: 50,
                fontWeight: 400,
                color: goldColor,
                fontVariantNumeric: "tabular-nums",
                letterSpacing: 2,
                textShadow: "0 0 24px rgba(255, 224, 163, 0.35)",
              }}
            >
              {currentKm.toLocaleString()}{" "}
              <span
                style={{
                  fontFamily: sansClean,
                  fontSize: 18,
                  fontWeight: 300,
                  letterSpacing: 2,
                  color: "rgba(255,255,255,0.62)",
                }}
              >
                KM
              </span>
            </div>
          </div>
        </div>

        {/* Hairline Glowing Route Progress (adapts gracefully from 3 to 20+ stops) */}
        <div style={{ display: "flex", alignItems: "center", gap: timeline.length > 8 ? 6 : 10 }}>
          {timeline.map((b, i) => {
            const reached = i <= activeIdx;
            const isNow = i === activeIdx;
            const compact = timeline.length > 7;
            return (
              <div
                key={`prog-${i}`}
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 10,
                  minWidth: 0,
                }}
              >
                <div
                  style={{
                    width: "100%",
                    height: isNow ? 2.5 : 1.5,
                    borderRadius: 99,
                    background: isNow
                      ? `linear-gradient(90deg, ${goldColor}, ${accentColor})`
                      : reached
                      ? "rgba(255, 224, 163, 0.65)"
                      : "rgba(255, 255, 255, 0.16)",
                    boxShadow: isNow ? `0 0 12px ${accentColor}` : "none",
                  }}
                />
                {(!compact || isNow || i === 0 || i === timeline.length - 1) ? (
                  <span
                    style={{
                      fontFamily: serifZh,
                      fontSize: compact ? 15 : 18,
                      letterSpacing: compact ? 1 : 2,
                      whiteSpace: "nowrap",
                      fontWeight: isNow ? 600 : 300,
                      color: isNow
                        ? "#FFFFFF"
                        : reached
                        ? "rgba(255, 255, 255, 0.72)"
                        : "rgba(255, 255, 255, 0.34)",
                    }}
                  >
                    {b.name}
                  </span>
                ) : (
                  <span
                    style={{
                      fontFamily: serifEn,
                      fontSize: 12,
                      color: reached ? "rgba(255, 224, 163, 0.55)" : "rgba(255, 255, 255, 0.22)",
                    }}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
