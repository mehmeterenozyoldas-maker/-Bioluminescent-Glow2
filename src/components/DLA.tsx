import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three-stdlib';
import { createNoise3D } from 'simplex-noise';

const PARTICLE_COUNT = 8000;
const RADIUS = 0.5;
const COLLISION_DIST_SQ = (RADIUS * 2) * (RADIUS * 2);

class SpatialHash {
  private cellSize: number;
  private map: Map<string, THREE.Vector3[]>;

  constructor(cellSize: number) {
    this.cellSize = cellSize;
    this.map = new Map();
  }

  private hash(v: THREE.Vector3): string {
    const x = Math.floor(v.x / this.cellSize);
    const y = Math.floor(v.y / this.cellSize);
    const z = Math.floor(v.z / this.cellSize);
    return `${x},${y},${z}`;
  }

  add(v: THREE.Vector3) {
    const h = this.hash(v);
    if (!this.map.has(h)) this.map.set(h, []);
    this.map.get(h)!.push(v);
  }

  getNeighbors(v: THREE.Vector3): THREE.Vector3[] {
    const cx = Math.floor(v.x / this.cellSize);
    const cy = Math.floor(v.y / this.cellSize);
    const cz = Math.floor(v.z / this.cellSize);
    const neighbors: THREE.Vector3[] = [];

    // Local loop optimization
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let z = cz - 1; z <= cz + 1; z++) {
          const cell = this.map.get(`${x},${y},${z}`);
          if (cell) {
            for (let i = 0; i < cell.length; i++) {
              neighbors.push(cell[i]);
            }
          }
        }
      }
    }
    return neighbors;
  }
}

function randomizeVector(v: THREE.Vector3) {
  const u = Math.random() * 2 - 1;
  const theta = Math.random() * 2 * Math.PI;
  const r = Math.sqrt(1 - u * u);
  v.set(r * Math.cos(theta), r * Math.sin(theta), u);
}

export default function DLA() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loadingPct, setLoadingPct] = useState(0);
  const [isComputing, setIsComputing] = useState(true);

  useEffect(() => {
    if (!containerRef.current) return;

    // --- Scene Setup ---
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x050510, 0.015);
    const bgCol = new THREE.Color(0x050510);
    scene.background = bgCol;

    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 0, 60);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Important for visually correct colors + light
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.autoRotate = false; // We do custom rotation
    
    // Remove any previously appended children on HMR
    containerRef.current.innerHTML = "";
    containerRef.current.appendChild(renderer.domElement);

    // --- Lighting ---
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.2);
    scene.add(ambientLight);

    const pl1 = new THREE.PointLight(0x00ffff, 4.0, 100);
    pl1.position.set(-20, 20, 20);
    scene.add(pl1);

    const pl2 = new THREE.PointLight(0xff00ff, 4.0, 100);
    pl2.position.set(20, -20, 20);
    scene.add(pl2);
    
    const pl3 = new THREE.PointLight(0xffaa00, 2.0, 150);
    pl3.position.set(0, 20, -30);
    scene.add(pl3);

    // Backlight for eerie glow
    const pl4 = new THREE.PointLight(0x00aaff, 3.0, 150);
    pl4.position.set(0, -30, -30);
    scene.add(pl4);

    // Add a subtle directional light just for general volume shape
    const dl = new THREE.DirectionalLight(0xffffff, 0.5);
    dl.position.set(10, 20, 30);
    scene.add(dl);

    // --- Materials & Instancing ---
    const geometry = new THREE.SphereGeometry(RADIUS, 16, 16);
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.3,
      metalness: 0.1,
    });

    const instancedMesh = new THREE.InstancedMesh(geometry, material, PARTICLE_COUNT);
    instancedMesh.count = 0; // Starts empty
    instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    
    const group = new THREE.Group();
    group.add(instancedMesh);
    scene.add(group);

    let activeParticlesCount = 0;
    let isFullyComputed = false;

    // Resize handler
    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    // --- DLA Computation ---
    const runDLA = async () => {
      const noise3D = createNoise3D();
      const seeds = [
        new THREE.Vector3(-6, 0, 0),
        new THREE.Vector3(6, 0, 0)
      ];

      const hash = new SpatialHash(RADIUS * 4);
      hash.add(seeds[0]);
      hash.add(seeds[1]);

      let maxDist = 6;
      
      const dummy = new THREE.Object3D();
      const currentP = new THREE.Vector3();
      const randomDirVector = new THREE.Vector3();
      const dirToCenter = new THREE.Vector3();

      function getColor(p: THREE.Vector3) {
        const d = Math.min(p.distanceTo(seeds[0]), p.distanceTo(seeds[1]));
        const n = noise3D(p.x * 0.1, p.y * 0.1, p.z * 0.1) * 2.5; 
        const val = Math.max(0, Math.min(1, (d + n) / 20.0));
        
        // Dark Cyan -> Vibrant Pink -> Deep Orange
        const c1 = new THREE.Color(0x00e5ff);
        const c2 = new THREE.Color(0xff0055);
        const c3 = new THREE.Color(0xff7700);
        
        const c = new THREE.Color();
        if (val < 0.5) {
          c.lerpColors(c1, c2, val * 2.0);
        } else {
          c.lerpColors(c2, c3, (val - 0.5) * 2.0);
        }
        return c;
      }

      // Add seeds directly to instancedMesh
      dummy.position.copy(seeds[0]);
      dummy.updateMatrix();
      instancedMesh.setMatrixAt(0, dummy.matrix);
      instancedMesh.setColorAt(0, getColor(seeds[0]));

      dummy.position.copy(seeds[1]);
      dummy.updateMatrix();
      instancedMesh.setMatrixAt(1, dummy.matrix);
      instancedMesh.setColorAt(1, getColor(seeds[1]));
      
      // Update instancedMesh
      instancedMesh.instanceMatrix.needsUpdate = true;
      if (instancedMesh.instanceColor) instancedMesh.instanceColor.needsUpdate = true;
      
      for (let i = 2; i < PARTICLE_COUNT; i++) {
        // Yield periodically
        if (i % 250 === 0) {
          setLoadingPct(Math.floor((i / PARTICLE_COUNT) * 100));
          await new Promise(r => setTimeout(r, 0));
        }

        let spawnDist = maxDist + 2;
        randomizeVector(currentP);
        currentP.multiplyScalar(spawnDist);
        let jumps = 0;

        while (true) {
          const r = currentP.length();
          let stepSize = RADIUS * 0.8;

          if (r > maxDist + RADIUS * 4) {
            stepSize = Math.max(RADIUS, r - maxDist - RADIUS * 2);
            dirToCenter.copy(currentP).normalize().multiplyScalar(-1);
            randomizeVector(randomDirVector);
            dirToCenter.add(randomDirVector.multiplyScalar(0.7)).normalize();
            currentP.add(dirToCenter.multiplyScalar(stepSize));
          } else {
            randomizeVector(randomDirVector);
            currentP.add(randomDirVector.multiplyScalar(stepSize));
          }

          if (currentP.lengthSq() > (spawnDist + 5) ** 2) {
            randomizeVector(currentP);
            currentP.multiplyScalar(spawnDist);
          }

          const neighbors = hash.getNeighbors(currentP);
          let stuck = false;
          for (let j = 0; j < neighbors.length; j++) {
            if (currentP.distanceToSquared(neighbors[j]) <= COLLISION_DIST_SQ) {
              stuck = true;
              break;
            }
          }

          if (stuck) {
            const finalP = currentP.clone();
            hash.add(finalP);
            maxDist = Math.max(maxDist, currentP.length());
            
            dummy.position.copy(finalP);
            dummy.updateMatrix();
            instancedMesh.setMatrixAt(i, dummy.matrix);
            instancedMesh.setColorAt(i, getColor(finalP));
            break;
          }

          jumps++;
          // safety break
          if (jumps > 3000) {
            randomizeVector(currentP);
            currentP.multiplyScalar(spawnDist);
            jumps = 0;
          }
        }
      }

      setLoadingPct(100);
      setIsComputing(false);
      isFullyComputed = true;

      // Final matrix push
      instancedMesh.instanceMatrix.needsUpdate = true;
      if (instancedMesh.instanceColor) instancedMesh.instanceColor.needsUpdate = true;
    };

    runDLA();

    // --- Animation Loop ---
    let frameId: number;
    const tick = () => {
      frameId = requestAnimationFrame(tick);

      // Rotate whole structure organically
      group.rotation.y += 0.001;
      group.rotation.x += 0.0005;
      group.rotation.z += 0.0002;
      
      controls.update();

      if (isFullyComputed && activeParticlesCount < PARTICLE_COUNT) {
        // "Animate the growth by revealing the instances over time rather than calculating the DLA heavily on every frame."
        // Reveal 20 instances per frame
        activeParticlesCount = Math.min(PARTICLE_COUNT, activeParticlesCount + 20);
        instancedMesh.count = activeParticlesCount;
      }
      
      renderer.render(scene, camera);
    };

    tick();

    // --- Cleanup ---
    return () => {
      window.removeEventListener('resize', handleResize);
      cancelAnimationFrame(frameId);
      controls.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="relative w-full h-screen overflow-hidden bg-[#050510]">
      <div ref={containerRef} className="absolute inset-0" />
      
      {/* Loading Overlay */}
      <div 
        className={`absolute inset-0 flex flex-col items-center justify-center z-10 pointer-events-none bg-[#050510] bg-opacity-80 transition-opacity duration-1000 ${
          isComputing ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="space-y-4 text-center">
          <h1 className="text-2xl md:text-4xl font-mono text-cyan-400 font-bold tracking-widest uppercase shadow-lg shadow-cyan-900/50 p-2 rounded">
            Simulating Biological Growth
          </h1>
          <div className="w-64 h-1 bg-gray-800 mx-auto rounded overflow-hidden">
            <div 
              className="h-full bg-cyan-400 transition-all duration-300 ease-out" 
              style={{ width: `${loadingPct}%` }}
            />
          </div>
          <p className="font-mono text-sm text-cyan-200">
            Generating DLA Particles: {loadingPct}%
          </p>
        </div>
      </div>
    </div>
  );
}
