/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import type { ObjectSpec } from '../types/scene.ts';
import { toVec3Tuple } from './sceneNormalization.ts';

function createOffscreenCanvas(width = 512, height = 512): any {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  const rgba = new Uint8ClampedArray(128 * 128 * 4);
  const ctx: any = {
    fillStyle: '#334155',
    strokeStyle: '#1e293b',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    fillRect: (x: number, y: number, w: number, h: number) => {
      const hex = String(ctx.fillStyle || '#334155');
      let r = 80, g = 90, b = 110;
      if (hex.startsWith('#') && hex.length >= 7) {
        r = parseInt(hex.slice(1, 3), 16) || 0;
        g = parseInt(hex.slice(3, 5), 16) || 0;
        b = parseInt(hex.slice(5, 7), 16) || 0;
      }
      const x0 = Math.max(0, Math.floor((x / width) * 128));
      const y0 = Math.max(0, Math.floor((y / height) * 128));
      const x1 = Math.min(128, Math.ceil(((x + w) / width) * 128));
      const y1 = Math.min(128, Math.ceil(((y + h) / height) * 128));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * 128 + px) * 4;
          rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
        }
      }
    },
    beginPath: () => {},
    moveTo: () => {},
    bezierCurveTo: () => {},
    stroke: () => {},
    arc: () => {},
    fill: () => {},
    fillText: () => {},
  };
  return {
    width: 128,
    height: 128,
    __rgbaW: 128,
    __rgbaH: 128,
    __rgbaBuffer: rgba,
    getContext: () => ctx,
  };
}

// Texture generator for procedural wood, canvas, and asphalt
export function createProceduralCanvasTexture(type: 'wood' | 'fabric' | 'screen' | 'rain-asphalt'): THREE.CanvasTexture {
  const canvas = createOffscreenCanvas(512, 512);
  const ctx = canvas.getContext('2d')!;

  if (type === 'wood') {
    ctx.fillStyle = '#3a271c';
    ctx.fillRect(0, 0, 512, 512);
    // Draw wood grain lines
    ctx.strokeStyle = '#271911';
    ctx.lineWidth = 2;
    for (let i = 0; i < 512; i += 6) {
      ctx.beginPath();
      ctx.moveTo(0, i + Math.sin(i * 0.05) * 4);
      ctx.bezierCurveTo(150, i + 8, 350, i - 8, 512, i + 4);
      ctx.stroke();
    }
  } else if (type === 'fabric') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#64748b';
    for (let x = 0; x < 512; x += 4) {
      for (let y = 0; y < 512; y += 4) {
        if ((x + y) % 8 === 0) {
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }
  } else if (type === 'screen') {
    // Smartphone incoming call UI screen
    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, 512, 512);
    
    // Status bar
    ctx.fillStyle = '#94a3b8';
    ctx.font = '24px monospace';
    ctx.fillText('07:15 AM', 32, 48);
    ctx.fillText('100%', 420, 48);

    // Caller Avatar circle
    ctx.beginPath();
    ctx.arc(256, 180, 70, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Call icon / text
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 32px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Incoming Call', 256, 290);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '22px sans-serif';
    ctx.fillText('Studio Production', 256, 330);

    // Green accept button
    ctx.beginPath();
    ctx.arc(160, 420, 44, 0, Math.PI * 2);
    ctx.fillStyle = '#22c55e';
    ctx.fill();

    // Red decline button
    ctx.beginPath();
    ctx.arc(352, 420, 44, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
  } else if (type === 'rain-asphalt') {
    ctx.fillStyle = '#0f141c';
    ctx.fillRect(0, 0, 512, 512);
    // Subtle road noise
    for (let i = 0; i < 3000; i++) {
      const rx = Math.random() * 512;
      const ry = Math.random() * 512;
      ctx.fillStyle = Math.random() > 0.5 ? '#1a2230' : '#080a10';
      ctx.fillRect(rx, ry, 2, 2);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Builds a composite, multi-part Bed object with frame, mattress, pillows, and duvet
 */
export function buildCompositeBed(): THREE.Group {
  const bedGroup = new THREE.Group();
  bedGroup.name = 'composite_bed';

  const woodTexture = createProceduralCanvasTexture('wood');
  const fabricTexture = createProceduralCanvasTexture('fabric');

  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTexture,
    roughness: 0.55,
    metalness: 0.1,
  });

  const mattressMat = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    roughness: 0.85,
    metalness: 0.02,
  });

  const duvetMat = new THREE.MeshStandardMaterial({
    map: fabricTexture,
    roughness: 0.75,
    metalness: 0.05,
  });

  const pillowMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.9,
    metalness: 0.02,
  });

  // 1. Bed Frame Base
  const baseGeo = new THREE.BoxGeometry(2.3, 0.35, 3.3);
  const baseMesh = new THREE.Mesh(baseGeo, woodMat);
  baseMesh.position.y = 0.175;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  bedGroup.add(baseMesh);

  // 2. Headboard
  const headboardGeo = new THREE.BoxGeometry(2.4, 1.4, 0.25);
  const headboard = new THREE.Mesh(headboardGeo, woodMat);
  headboard.position.set(0, 0.85, -1.55);
  headboard.castShadow = true;
  headboard.receiveShadow = true;
  bedGroup.add(headboard);

  // 3. Mattress
  const mattressGeo = new THREE.BoxGeometry(2.1, 0.38, 3.0);
  const mattress = new THREE.Mesh(mattressGeo, mattressMat);
  mattress.position.set(0, 0.45, 0.05);
  mattress.castShadow = true;
  mattress.receiveShadow = true;
  bedGroup.add(mattress);

  // 4. Duvet / Blanket (covering bottom 70% of bed)
  const duvetGeo = new THREE.BoxGeometry(2.14, 0.22, 2.1);
  const duvet = new THREE.Mesh(duvetGeo, duvetMat);
  duvet.position.set(0, 0.62, 0.5);
  duvet.castShadow = true;
  duvet.receiveShadow = true;
  bedGroup.add(duvet);

  // 5. Pillow Left & Right
  const pillowGeo = new THREE.BoxGeometry(0.85, 0.18, 0.55);
  const pillowLeft = new THREE.Mesh(pillowGeo, pillowMat);
  pillowLeft.position.set(-0.52, 0.7, -0.95);
  pillowLeft.rotation.x = 0.15;
  pillowLeft.castShadow = true;
  bedGroup.add(pillowLeft);

  const pillowRight = new THREE.Mesh(pillowGeo, pillowMat);
  pillowRight.position.set(0.52, 0.7, -0.95);
  pillowRight.rotation.x = 0.15;
  pillowRight.castShadow = true;
  bedGroup.add(pillowRight);

  return bedGroup;
}

/**
 * Builds an articulated Humanoid character lying in bed that can stir, lift head, and reach for phone
 */
export function buildArticulatedCharacter(): THREE.Group {
  const characterGroup = new THREE.Group();
  characterGroup.name = 'sleeping_humanoid';

  const skinMat = new THREE.MeshStandardMaterial({
    color: '#e7a07e',
    roughness: 0.65,
    metalness: 0.05,
  });

  const pajamasMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.8,
    metalness: 0.02,
  });

  const hairMat = new THREE.MeshStandardMaterial({
    color: '#261a14',
    roughness: 0.7,
    metalness: 0.1,
  });

  // Torso (pivoting at hips)
  const torsoGroup = new THREE.Group();
  torsoGroup.name = 'char_torso_pivot';
  torsoGroup.position.set(0, 0.68, -0.3); // hip position

  const torsoMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.65, 0.25, 0.85),
    pajamasMat
  );
  torsoMesh.position.set(0, 0.12, -0.35);
  torsoMesh.castShadow = true;
  torsoGroup.add(torsoMesh);

  // Neck & Head Pivot
  const headPivot = new THREE.Group();
  headPivot.name = 'char_head_pivot';
  headPivot.position.set(0, 0.18, -0.78);

  const headMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 24, 24),
    skinMat
  );
  headMesh.scale.set(0.9, 1.1, 1.0);
  headMesh.castShadow = true;
  headPivot.add(headMesh);

  // Hair
  const hairMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.19, 16, 16),
    hairMat
  );
  hairMesh.position.set(0, 0.04, -0.04);
  headPivot.add(hairMesh);

  torsoGroup.add(headPivot);

  // Right Arm (reaches toward nightstand at x = -1.6)
  const rightArmPivot = new THREE.Group();
  rightArmPivot.name = 'char_right_arm_pivot';
  rightArmPivot.position.set(-0.36, 0.12, -0.65); // shoulder

  const upperArm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.06, 0.45, 12),
    pajamasMat
  );
  upperArm.position.set(0, -0.2, 0);
  rightArmPivot.add(upperArm);

  const forearmPivot = new THREE.Group();
  forearmPivot.name = 'char_forearm_pivot';
  forearmPivot.position.set(0, -0.4, 0);

  const forearm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.05, 0.4, 12),
    skinMat
  );
  forearm.position.set(0, -0.2, 0);
  forearmPivot.add(forearm);

  const hand = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.1, 0.05),
    skinMat
  );
  hand.position.set(0, -0.42, 0);
  forearmPivot.add(hand);

  rightArmPivot.add(forearmPivot);
  torsoGroup.add(rightArmPivot);

  // Left Arm (resting gently on chest/bed)
  const leftArm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.065, 0.055, 0.7, 12),
    pajamasMat
  );
  leftArm.position.set(0.38, 0.08, -0.35);
  leftArm.rotation.set(0.2, 0, -0.1);
  leftArm.castShadow = true;
  torsoGroup.add(leftArm);

  characterGroup.add(torsoGroup);

  // Initial lying down pose
  torsoGroup.rotation.x = 0;
  headPivot.rotation.x = 0.05;
  rightArmPivot.rotation.set(0.3, 0.2, 0.2);

  return characterGroup;
}

/**
 * Builds a modern high-end Smartphone with aluminum frame, camera bump, and emissive screen
 */
export function buildCompositePhone(): THREE.Group {
  const phoneGroup = new THREE.Group();
  phoneGroup.name = 'composite_phone';

  const screenTex = createProceduralCanvasTexture('screen');

  // Metal chassis
  const bodyGeo = new THREE.BoxGeometry(0.24, 0.02, 0.46);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.2,
    metalness: 0.9,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  phoneGroup.add(bodyMesh);

  // Screen with incoming call map
  const screenGeo = new THREE.PlaneGeometry(0.22, 0.44);
  const screenMat = new THREE.MeshStandardMaterial({
    map: screenTex,
    roughness: 0.1,
    metalness: 0.1,
    emissive: '#38bdf8',
    emissiveIntensity: 0.8,
  });
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.rotation.x = -Math.PI / 2;
  screenMesh.position.y = 0.011;
  phoneGroup.add(screenMesh);

  // Camera Island on back
  const camBumpGeo = new THREE.BoxGeometry(0.08, 0.008, 0.1);
  const camBumpMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.3, metalness: 0.8 });
  const camBump = new THREE.Mesh(camBumpGeo, camBumpMat);
  camBump.position.set(0.06, -0.012, -0.14);
  phoneGroup.add(camBump);

  return phoneGroup;
}

/**
 * Builds Bedside Nightstand with drawer and brass handle
 */
export function buildCompositeNightstand(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'composite_nightstand';

  const woodTexture = createProceduralCanvasTexture('wood');
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTexture,
    roughness: 0.5,
    metalness: 0.1,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: '#f59e0b',
    roughness: 0.25,
    metalness: 0.9,
  });

  // Table body
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.1, 0.85), woodMat);
  body.position.y = 0.55;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Drawer face indentation
  const drawerFace = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.32, 0.03), woodMat);
  drawerFace.position.set(0, 0.75, 0.44);
  group.add(drawerFace);

  // Brass handle
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.2, 16), brassMat);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(0, 0.75, 0.47);
  group.add(handle);

  return group;
}

/**
 * Builds a table lamp with warm shade and base
 */
export function buildCompositeLamp(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'composite_lamp';

  const brassMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.2,
    metalness: 0.85,
  });

  const shadeMat = new THREE.MeshStandardMaterial({
    color: '#fef3c7',
    roughness: 0.8,
    metalness: 0.05,
    emissive: '#f59e0b',
    emissiveIntensity: 0.35,
  });

  // Base
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.06, 24), brassMat);
  base.position.y = 0.03;
  base.castShadow = true;
  group.add(base);

  // Stem
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.55, 16), brassMat);
  stem.position.y = 0.32;
  stem.castShadow = true;
  group.add(stem);

  // Shade
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 0.35, 24, 1, true), shadeMat);
  shade.position.y = 0.65;
  shade.castShadow = true;
  group.add(shade);

  return group;
}

/**
 * Procedural Rain & Atmosphere Particle System
 */
export function buildRainParticles(count = 1500): THREE.Points {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 16;
    positions[i * 3 + 1] = Math.random() * 12;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 16;
    velocities[i] = 12 + Math.random() * 8;
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('velocity', new THREE.BufferAttribute(velocities, 1));

  const material = new THREE.PointsMaterial({
    color: '#38bdf8',
    size: 0.08,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'rain_particles';
  return points;
}

/**
 * Builds a stylized 3D vehicle (sedan / coupe / cyberpunk cruiser) matching the active scene style
 */
export function buildCompositeCar(color = '#2563eb', emissive = '#38bdf8'): THREE.Group {
  const carGroup = new THREE.Group();
  carGroup.name = 'composite_car';

  const bodyMat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.28,
    metalness: 0.72,
  });
  const cabinMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.12,
    metalness: 0.9,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#18181b',
    roughness: 0.85,
    metalness: 0.1,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.25,
    metalness: 0.9,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#fffbeb',
    emissive: '#fde68a',
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    emissive: emissive === '#38bdf8' ? '#ef4444' : emissive,
    emissiveIntensity: 1.3,
    roughness: 0.2,
  });

  // Lower chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.56, 4.1), bodyMat);
  chassis.position.set(0, 0.52, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  carGroup.add(chassis);

  // Upper cabin / greenhouse
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.48, 2.05), cabinMat);
  cabin.position.set(0, 1.0, -0.15);
  cabin.castShadow = true;
  carGroup.add(cabin);

  // Roof cap matching body color
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.08, 1.85), bodyMat);
  roof.position.set(0, 1.24, -0.15);
  roof.castShadow = true;
  carGroup.add(roof);

  // Headlights & Taillights
  [-0.64, 0.64].forEach((x) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.08), headlightMat);
    hl.position.set(x, 0.58, 2.06);
    carGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.08), taillightMat);
    tl.position.set(x, 0.58, -2.06);
    carGroup.add(tl);
  });

  // 4 Wheels + Rims
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 20);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.28, 12);
  rimGeo.rotateZ(Math.PI / 2);

  [
    [-0.92, 0.36, 1.28],
    [0.92, 0.36, 1.28],
    [-0.92, 0.36, -1.28],
    [0.92, 0.36, -1.28],
  ].forEach(([wx, wy, wz]) => {
    const tire = new THREE.Mesh(wheelGeo, tireMat);
    tire.position.set(wx, wy, wz);
    tire.castShadow = true;
    carGroup.add(tire);

    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, wy, wz);
    carGroup.add(rim);
  });

  return carGroup;
}

/**
 * Universal procedural model dispatcher
 */
export function createObjectFromSpec(spec: ObjectSpec): THREE.Object3D {
  const shape = spec.geometry?.shape;

  let obj: THREE.Object3D;

  if (shape === 'bed') {
    obj = buildCompositeBed();
  } else if (shape === 'humanoid') {
    obj = buildArticulatedCharacter();
  } else if (shape === 'phone') {
    obj = buildCompositePhone();
  } else if (shape === 'nightstand') {
    obj = buildCompositeNightstand();
  } else if (shape === 'lamp') {
    obj = buildCompositeLamp();
  } else if (shape === 'car') {
    obj = buildCompositeCar(spec.material?.color || '#2563eb', spec.material?.emissive || '#ef4444');
  } else if (spec.type === 'particles') {
    obj = buildRainParticles(1200);
  } else {
    // Standard PBR mesh
    let geo: THREE.BufferGeometry;
    const args = spec.geometry?.args || [1, 1, 1];

    switch (shape) {
      case 'sphere':
        geo = new THREE.SphereGeometry(args[0] || 1, args[1] || 32, args[2] || 32);
        break;
      case 'cylinder':
        geo = new THREE.CylinderGeometry(args[0] || 1, args[1] || 1, args[2] || 2, args[3] || 32);
        break;
      case 'capsule':
        geo = new THREE.CapsuleGeometry(args[0] || 0.5, args[1] || 1, 8, 16);
        break;
      case 'ring':
        geo = new THREE.RingGeometry(args[0] || 1, args[1] || 2, args[2] || 32);
        break;
      case 'plane':
        geo = new THREE.PlaneGeometry(args[0] || 1, args[1] || 1);
        break;
      case 'box':
      default:
        geo = new THREE.BoxGeometry(args[0] || 1, args[1] || 1, args[2] || 1);
        break;
    }

    const mat = new THREE.MeshStandardMaterial({
      color: spec.material?.color ? new THREE.Color(spec.material.color) : new THREE.Color(0x94a3b8),
      roughness: spec.material?.roughness ?? 0.5,
      metalness: spec.material?.metalness ?? 0.1,
      emissive: spec.material?.emissive ? new THREE.Color(spec.material.emissive) : new THREE.Color(0x000000),
      emissiveIntensity: spec.material?.emissiveIntensity ?? 0,
      wireframe: spec.material?.wireframe ?? false,
      transparent: spec.material?.transparent ?? false,
      opacity: spec.material?.opacity ?? 1.0,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = spec.castShadow ?? true;
    mesh.receiveShadow = spec.receiveShadow ?? true;
    obj = mesh;
  }

  obj.name = spec.id;
  const pos = toVec3Tuple(spec.position, [0, 0, 0]);
  const rot = toVec3Tuple(spec.rotation, [0, 0, 0]);
  const scl = toVec3Tuple(spec.scale, [1, 1, 1]);
  obj.position.set(pos[0], pos[1], pos[2]);
  obj.rotation.set(rot[0], rot[1], rot[2]);
  obj.scale.set(scl[0], scl[1], scl[2]);

  return obj;
}
