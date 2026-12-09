import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { COUNTRIES_DATA, CountryData } from '../data/countriesPopulation';
import { getOptimalCameraDistance } from '../lib/populationClock';
import {
  createAllCountryBordersGeometry,
  createCountryHighlightBorderGeometry,
  createEarthTextures,
  findCountryAtLatLng,
  latLngToVector3,
  vector3ToLatLng,
} from '../lib/globeGeometry';

interface PopulationGlobeProps {
  focusedCountry: CountryData | null;
  autoRotate: boolean;
  resetSignal: number;
  onSelectCountry: (country: CountryData) => void;
}

// Reusable math scratch objects (zero per-frame GC allocation)
const _upVec = new THREE.Vector3(0, 1, 0);
const _surfacePos = new THREE.Vector3();
const _surfaceNormal = new THREE.Vector3();
const _targetDir = new THREE.Vector3();
const _currentDir = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();
const _quat = new THREE.Quaternion();
const _identityQuat = new THREE.Quaternion();
const _stepQuat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _color = new THREE.Color();

const OVERVIEW_DISTANCE = 3.05;

function getPortraitDistanceScale(aspect: number, isZoomed: boolean): number {
  if (aspect >= 1) return 1;
  // On 9:16 vertical screens (aspect ~0.5625), back the camera up so Earth fits cleanly inside horizontal edges
  return isZoomed
    ? Math.min(1.52, 0.86 / Math.max(0.48, aspect))
    : Math.min(1.88, 1.06 / Math.max(0.48, aspect));
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Builds a composite 5-part 3D demographic target beacon placed at the focused country's centroid.
 */
function buildTargetBeaconGroup(): {
  group: THREE.Group;
  pulseRing: THREE.Mesh;
  apexCrystal: THREE.Mesh;
  pillar: THREE.Mesh;
} {
  const group = new THREE.Group();

  // 1. Base metallic anchor collar sitting flush on surface
  const collarGeo = new THREE.TorusGeometry(0.022, 0.0032, 12, 36);
  collarGeo.rotateX(Math.PI / 2);
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.7,
    metalness: 0.85,
    roughness: 0.22,
  });
  const collar = new THREE.Mesh(collarGeo, collarMat);
  group.add(collar);

  // 2. Expanding radar pulse ring
  const pulseGeo = new THREE.RingGeometry(0.024, 0.032, 40);
  pulseGeo.rotateX(-Math.PI / 2);
  const pulseMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
  pulseRing.position.y = 0.003;
  group.add(pulseRing);

  // 3. Core demographic light spire (cylinder pivoted at base)
  const pillarGeo = new THREE.CylinderGeometry(0.0045, 0.009, 0.14, 16);
  pillarGeo.translate(0, 0.07, 0);
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.15,
    metalness: 0.2,
    roughness: 0.35,
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  group.add(pillar);

  // 4. Mid elevation telemetry collar ring
  const midRingGeo = new THREE.TorusGeometry(0.015, 0.0018, 10, 28);
  midRingGeo.rotateX(Math.PI / 2);
  const midRingMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.9,
    metalness: 0.75,
    roughness: 0.2,
  });
  const midRing = new THREE.Mesh(midRingGeo, midRingMat);
  midRing.position.y = 0.055;
  group.add(midRing);

  // 5. Rotating crown octahedron crystal at the apex
  const crystalGeo = new THREE.OctahedronGeometry(0.015, 0);
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfbbf24,
    emissiveIntensity: 1.2,
    metalness: 0.6,
    roughness: 0.15,
  });
  const apexCrystal = new THREE.Mesh(crystalGeo, crystalMat);
  apexCrystal.position.y = 0.165;
  group.add(apexCrystal);

  group.visible = false;
  return { group, pulseRing, apexCrystal, pillar };
}

export const PopulationGlobe: React.FC<PopulationGlobeProps> = ({
  focusedCountry,
  autoRotate,
  resetSignal,
  onSelectCountry,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  // Mutable refs so React state changes never tear down the WebGL context
  const onSelectRef = useRef(onSelectCountry);
  onSelectRef.current = onSelectCountry;

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const flightRef = useRef<{
    active: boolean;
    targetDir: THREE.Vector3;
    targetDist: number;
  }>({
    active: false,
    targetDir: new THREE.Vector3(0.4, 0.35, 0.85).normalize(),
    targetDist: OVERVIEW_DISTANCE,
  });

  const highlightUpdaterRef = useRef<((country: CountryData | null) => void) | null>(null);
  const aspectRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth / Math.max(1, window.innerHeight) : 16 / 9
  );

  // React to focusedCountry updates smoothly
  useEffect(() => {
    if (focusedCountry) {
      const dir = latLngToVector3(focusedCountry.lat, focusedCountry.lng, 1, new THREE.Vector3()).normalize();
      flightRef.current.targetDir.copy(dir);
      flightRef.current.targetDist =
        getOptimalCameraDistance(focusedCountry) * getPortraitDistanceScale(aspectRef.current, true);
      flightRef.current.active = true;
      highlightUpdaterRef.current?.(focusedCountry);
    } else {
      highlightUpdaterRef.current?.(null);
    }
  }, [focusedCountry]);

  // React to explicit globe reset button
  useEffect(() => {
    if (resetSignal === 0) return;
    flightRef.current.targetDir.set(0.25, 0.32, 0.91).normalize();
    flightRef.current.targetDist = OVERVIEW_DISTANCE * getPortraitDistanceScale(aspectRef.current, false);
    flightRef.current.active = true;
    highlightUpdaterRef.current?.(null);
  }, [resetSignal]);

  // Mount Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: isSoftwareGl ? 'default' : 'high-performance',
        failIfMajorPerformanceCaveat: false,
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    // Scene & Studio Environment Reflection
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050b16);
    scene.fog = new THREE.FogExp2(0x050b16, 0.018);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Camera
    const initialAspect =
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    aspectRef.current = initialAspect;
    const camera = new THREE.PerspectiveCamera(40, initialAspect, 0.08, 100);
    const initialDist = OVERVIEW_DISTANCE * getPortraitDistanceScale(initialAspect, false);
    camera.position.set(0.25, 0.32, 0.91).normalize().multiplyScalar(initialDist);

    // OrbitControls
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.28;
    controls.maxDistance = 7.5;
    controls.rotateSpeed = 0.65;
    controls.zoomSpeed = 0.85;
    controls.target.set(0, 0, 0);

    // Yield scripted camera flight whenever user manually drags/zooms
    const onControlStart = () => {
      flightRef.current.active = false;
    };
    controls.addEventListener('start', onControlStart);

    // 3-Point Studio Lighting Rig (warm key, cool hemisphere fill, cyan orbital rim)
    const hemiLight = new THREE.HemisphereLight(0xbcd8ff, 0x0b1629, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.2);
    keyLight.position.set(5.5, 3.8, 5.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rimLight.position.set(-5.0, -2.0, -4.5);
    scene.add(rimLight);

    // Deep-space starfield
    const starCount = 1200;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 16 + Math.random() * 14;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xcbd5e1,
      size: 0.08,
      transparent: true,
      opacity: 0.72,
      sizeAttenuation: true,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Globe Root Group
    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    // 1. Earth PBR Sphere with real world-atlas CanvasTexture + RoughnessMap
    const { albedoMap, roughnessMap } = createEarthTextures(renderer.capabilities.getMaxAnisotropy());
    const earthGeo = new THREE.SphereGeometry(1, 72, 54);
    const earthMat = new THREE.MeshStandardMaterial({
      map: albedoMap,
      roughnessMap,
      roughness: 0.85,
      metalness: 0.14,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    earthMesh.layers.enable(1); // Raycast layer 1
    globeGroup.add(earthMesh);

    // 2. Crisp 3D Country Borders
    const bordersGeo = createAllCountryBordersGeometry(1.0022);
    const bordersMat = new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.42,
    });
    const bordersLines = new THREE.LineSegments(bordersGeo, bordersMat);
    globeGroup.add(bordersLines);

    // 3. Atmospheric Fresnel Halo Shell
    const atmosGeo = new THREE.SphereGeometry(1.065, 56, 42);
    const atmosMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0x38bdf8) },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float fresnel = pow(max(0.0, 0.72 - dot(vNormal, -vViewDir)), 3.2);
          gl_FragColor = vec4(uColor, fresnel * 0.65);
        }
      `,
    });
    const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
    globeGroup.add(atmosMesh);

    // 4. Instanced 3D Population Spikes across all countries
    const spikeGeo = new THREE.CylinderGeometry(0.0024, 0.0046, 1, 8);
    spikeGeo.translate(0, 0.5, 0); // Pivot at base so it grows outward from surface
    const spikeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.45,
      emissive: 0x78350f,
      emissiveIntensity: 0.45,
    });
    const spikeInstanced = new THREE.InstancedMesh(spikeGeo, spikeMat, COUNTRIES_DATA.length);
    for (let i = 0; i < COUNTRIES_DATA.length; i++) {
      const c = COUNTRIES_DATA[i];
      const pop = Math.max(c.pop2026, 10_000);
      // Logarithmic height curve so megacountries stand out clearly without dwarfing mid-size nations
      const normalized = Math.max(0, (Math.log10(pop) - 4.2) / 5.0);
      const height = 0.012 + Math.pow(normalized, 2.1) * 0.165;

      latLngToVector3(c.lat, c.lng, 1.001, _surfacePos);
      _surfaceNormal.copy(_surfacePos).normalize();
      _quat.setFromUnitVectors(_upVec, _surfaceNormal);
      _scale.set(1, height, 1);
      _mat4.compose(_surfacePos, _quat, _scale);
      spikeInstanced.setMatrixAt(i, _mat4);

      // Color ramp from cool sky-cyan -> warm gold -> luminous amber-coral
      if (pop >= 200_000_000) _color.setHex(0xfbbf24);
      else if (pop >= 50_000_000) _color.setHex(0xf59e0b);
      else if (pop >= 12_000_000) _color.setHex(0x2dd4bf);
      else _color.setHex(0x38bdf8);
      spikeInstanced.setColorAt(i, _color);
    }
    spikeInstanced.instanceMatrix.needsUpdate = true;
    if (spikeInstanced.instanceColor) spikeInstanced.instanceColor.needsUpdate = true;
    spikeInstanced.computeBoundingSphere();
    globeGroup.add(spikeInstanced);

    // 5. Focused Country Border Glow & 5-part Target Beacon
    const { group: beaconGroup, pulseRing, apexCrystal, pillar } = buildTargetBeaconGroup();
    globeGroup.add(beaconGroup);

    let highlightBorderMesh: THREE.LineSegments | null = null;
    const highlightBorderMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.98,
    });

    const updateHighlight = (country: CountryData | null) => {
      if (highlightBorderMesh) {
        globeGroup.remove(highlightBorderMesh);
        highlightBorderMesh.geometry.dispose();
        highlightBorderMesh = null;
      }

      if (!country) {
        beaconGroup.visible = false;
        return;
      }

      const borderGeo = createCountryHighlightBorderGeometry(country.isoNumeric, 1.0055);
      if (borderGeo) {
        highlightBorderMesh = new THREE.LineSegments(borderGeo, highlightBorderMat);
        globeGroup.add(highlightBorderMesh);
      }

      // Position and orient the 5-part target beacon perpendicular to Earth's surface
      latLngToVector3(country.lat, country.lng, 1.002, _surfacePos);
      _surfaceNormal.copy(_surfacePos).normalize();
      beaconGroup.position.copy(_surfacePos);
      beaconGroup.quaternion.setFromUnitVectors(_upVec, _surfaceNormal);

      const popNorm = Math.max(0.45, Math.min(1.5, (Math.log10(Math.max(country.pop2026, 100_000)) - 4.5) / 3.8));
      pillar.scale.set(1, popNorm, 1);
      apexCrystal.position.y = 0.14 * popNorm + 0.025;
      beaconGroup.visible = true;
    };

    highlightUpdaterRef.current = updateHighlight;
    // Apply initial focused country if already set
    if (focusedCountry) {
      updateHighlight(focusedCountry);
      const dir = latLngToVector3(focusedCountry.lat, focusedCountry.lng, 1, new THREE.Vector3()).normalize();
      flightRef.current.targetDir.copy(dir);
      flightRef.current.targetDist = getOptimalCameraDistance(focusedCountry);
      flightRef.current.active = true;
    }

    // Pre-warm shaders on hardware GPU
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Click-to-select country on the 3D Globe
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    let pointerDownX = 0;
    let pointerDownY = 0;

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - pointerDownX;
      const dy = e.clientY - pointerDownY;
      // Only trigger click if pointer didn't drag the globe
      if (dx * dx + dy * dy > 25) return;

      const rect = canvas.getBoundingClientRect();
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObject(earthMesh, false);
      if (hits.length > 0) {
        const localPoint = globeGroup.worldToLocal(hits[0].point.clone());
        const { lat, lng } = vector3ToLatLng(localPoint);
        const clickedCountry = findCountryAtLatLng(lat, lng);
        if (clickedCountry) {
          onSelectRef.current(clickedCountry);
        }
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);

    // WebGL context loss safety
    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    const onContextRestored = () => {
      renderer.render(scene, camera);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    // Responsive ResizeObserver
    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      const nextAspect = w / h;
      aspectRef.current = nextAspect;
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // Animation loop (paced properly with afterDraw on software WebGL)
    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;

      const delta = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();

      // 1. Smooth Spherical Camera Flight to Target Country
      if (flightRef.current.active) {
        const curDist = camera.position.length();
        _currentDir.copy(camera.position).normalize();
        _targetDir.copy(flightRef.current.targetDir);

        // Smooth slerp-like spherical angular step
        const t = 1 - Math.exp(-3.4 * delta);
        const angle = _currentDir.angleTo(_targetDir);
        if (angle > 0.001) {
          // Ensure antipodal flights have a clean rotation axis
          if (angle > Math.PI - 0.02) {
            _currentDir.lerp(_upVec, 0.05).normalize();
          }
          _quat.setFromUnitVectors(_currentDir, _targetDir);
          _stepQuat.copy(_identityQuat).slerp(_quat, t);
          _currentDir.applyQuaternion(_stepQuat).normalize();
        } else {
          _currentDir.copy(_targetDir);
        }

        const nextDist = THREE.MathUtils.damp(curDist, flightRef.current.targetDist, 3.8, delta);
        camera.position.copy(_currentDir).multiplyScalar(nextDist);
        camera.lookAt(0, 0, 0);

        if (angle < 0.004 && Math.abs(nextDist - flightRef.current.targetDist) < 0.006) {
          flightRef.current.active = false;
        }
      } else if (autoRotateRef.current) {
        // Gentle idle orbital rotation when watching globe overview
        const rotAngle = (isSoftwareGl ? 0.065 : 0.085) * delta;
        const cosA = Math.cos(rotAngle);
        const sinA = Math.sin(rotAngle);
        const x = camera.position.x;
        const z = camera.position.z;
        camera.position.x = x * cosA - z * sinA;
        camera.position.z = x * sinA + z * cosA;
        camera.lookAt(0, 0, 0);
      }

      // 2. Animate Target Beacon Pulse Ring & Crystal
      if (beaconGroup.visible) {
        const cycle = (elapsed * 0.85) % 1;
        const pulseScale = 1 + cycle * 2.4;
        pulseRing.scale.set(pulseScale, pulseScale, 1);
        (pulseRing.material as THREE.MeshBasicMaterial).opacity = (1 - cycle) * 0.85;
        apexCrystal.rotation.y = elapsed * 1.8;
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      highlightUpdaterRef.current = null;
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      // Dispose geometries, materials, and textures
      earthGeo.dispose();
      earthMat.dispose();
      albedoMap.dispose();
      roughnessMap.dispose();
      bordersGeo.dispose();
      bordersMat.dispose();
      atmosGeo.dispose();
      atmosMat.dispose();
      spikeGeo.dispose();
      spikeMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      highlightBorderMat.dispose();
      if (highlightBorderMesh) highlightBorderMesh.geometry.dispose();
      beaconGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
      envTarget.dispose();
      renderer.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  if (webglUnavailable) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#050b16] text-slate-200 p-8 text-center">
        <div className="max-w-md space-y-2">
          <h2 className="text-lg font-semibold">3D WebGL Viewport Unavailable</h2>
          <p className="text-sm text-slate-400">
            Enable hardware acceleration in your browser or OBS Browser Source to display the interactive 3D population globe.
          </p>
        </div>
      </div>
    );
  }

  return <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />;
};
