// Generates the reference voxel cartoon bots (GLB) with Idle / Walk / Talk / Typing clips:
// - public/glb/voxel_bot.glb (default / masculine & neutral rig)
// - public/glb/voxel_bot_feminine.glb (feminine rig with long hair, lashes, blouse bow & skirt)
// Tech-art spec: < 600 tris, 4 shared materials (Base + Shirt / Hair / Tie), no textures, named pivots for clips.
// `Typing` places the bot in a seated posture on the office chair with hands typing on the office laptop,
// while `Idle`, `Walk`, and `Talk` include matching hip and leg position tracks for smooth sit-to-stand
// and stand-to-sit crossfades.
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import fs from "node:fs";
import path from "node:path";

// Node polyfill: GLTFExporter (binary) relies on FileReader
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend && this.onloadend({ target: this });
      this.onload && this.onload({ target: this });
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result =
        "data:" +
        (blob.type || "application/octet-stream") +
        ";base64," +
        Buffer.from(buf).toString("base64");
      this.onloadend && this.onloadend({ target: this });
      this.onload && this.onload({ target: this });
    });
  }
};

// Materials: 1 vertex-coloured "Base" + 3 runtime-tintable materials (Shirt / Hair / Tie)
const mat = (name, color, vertexColors = false) => {
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.85,
    metalness: 0,
    vertexColors,
  });
  m.name = name;
  return m;
};

const C = {
  skin: 0xf2c79b,
  pants: 0x2b2f3a,
  skirt: 0x282f3c,
  eye: 0x111111,
  white: 0xffffff,
  mouth: 0x7a1f2b,
  lipRose: 0xb93b4b,
  shoe: 0x1b1b1f,
  cheek: 0xf59e9e,
};

const group = (name, x = 0, y = 0, z = 0) => {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  return g;
};

function buildClips(variant) {
  const legX = variant === "feminine" ? 0.115 : 0.13;
  const q = (x = 0, y = 0, z = 0) =>
    new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)).toArray();
  const qTrack = (node, times, eulers) =>
    new THREE.QuaternionKeyframeTrack(
      `${node}.quaternion`,
      times,
      eulers.flatMap((e) => q(...e)),
    );
  const vTrack = (node, prop, times, values) =>
    new THREE.VectorKeyframeTrack(`${node}.${prop}`, times, values.flat());

  // Idle — 2.2s standing breathing loop with matching hip/leg position tracks for sit-to-stand blending
  const it = [0, 0.55, 1.1, 1.65, 2.2];
  const idle = new THREE.AnimationClip("Idle", 2.2, [
    vTrack("Hips", "position", it, [
      [0, 0.75, 0],
      [0.024, 0.785, 0],
      [0, 0.75, 0],
      [-0.024, 0.785, 0],
      [0, 0.75, 0],
    ]),
    vTrack("LegL_Pivot", "position", [0, 2.2], [
      [-legX, 0.75, 0],
      [-legX, 0.75, 0],
    ]),
    vTrack("LegR_Pivot", "position", [0, 2.2], [
      [legX, 0.75, 0],
      [legX, 0.75, 0],
    ]),
    qTrack("HeadPivot", it, [
      [0, -0.22, 0],
      [0.07, 0.04, 0.04],
      [0, 0.24, 0],
      [-0.05, -0.02, -0.04],
      [0, -0.22, 0],
    ]),
    qTrack("ArmL_Pivot", it, [
      [0.06, 0, -0.1],
      [-0.08, 0, -0.18],
      [0.06, 0, -0.1],
      [-0.05, 0, -0.15],
      [0.06, 0, -0.1],
    ]),
    qTrack("ArmR_Pivot", it, [
      [-0.08, 0, 0.1],
      [0.06, 0, 0.18],
      [-0.08, 0, 0.1],
      [0.05, 0, 0.15],
      [-0.08, 0, 0.1],
    ]),
    qTrack("LegL_Pivot", [0, 2.2], [
      [0, 0, 0],
      [0, 0, 0],
    ]),
    qTrack("LegR_Pivot", [0, 2.2], [
      [0, 0, 0],
      [0, 0, 0],
    ]),
    vTrack("MouthPivot", "scale", [0, 2.2], [
      [1, 1, 1],
      [1, 1, 1],
    ]),
  ]);

  // Walk — 0.7s crisp bouncy voxel stride with standing hip/leg position tracks
  const wt = [0, 0.175, 0.35, 0.525, 0.7];
  const walk = new THREE.AnimationClip("Walk", 0.7, [
    vTrack("LegL_Pivot", "position", [0, 0.7], [
      [-legX, 0.75, 0],
      [-legX, 0.75, 0],
    ]),
    vTrack("LegR_Pivot", "position", [0, 0.7], [
      [legX, 0.75, 0],
      [legX, 0.75, 0],
    ]),
    qTrack("LegL_Pivot", wt, [
      [0, 0, 0],
      [0.85, 0, 0],
      [0, 0, 0],
      [-0.85, 0, 0],
      [0, 0, 0],
    ]),
    qTrack("LegR_Pivot", wt, [
      [0, 0, 0],
      [-0.85, 0, 0],
      [0, 0, 0],
      [0.85, 0, 0],
      [0, 0, 0],
    ]),
    qTrack("ArmL_Pivot", wt, [
      [0, 0, -0.1],
      [-0.9, 0, -0.12],
      [0, 0, -0.1],
      [0.9, 0, -0.12],
      [0, 0, -0.1],
    ]),
    qTrack("ArmR_Pivot", wt, [
      [0, 0, 0.1],
      [0.9, 0, 0.12],
      [0, 0, 0.1],
      [-0.9, 0, 0.12],
      [0, 0, 0.1],
    ]),
    vTrack("Hips", "position", wt, [
      [0, 0.75, 0],
      [0, 0.825, 0],
      [0, 0.75, 0],
      [0, 0.825, 0],
      [0, 0.75, 0],
    ]),
    qTrack("HeadPivot", wt, [
      [0, 0, 0],
      [0.05, 0.06, 0.07],
      [0, 0, 0],
      [0.05, -0.06, -0.07],
      [0, 0, 0],
    ]),
    vTrack("MouthPivot", "scale", [0, 0.7], [
      [1, 1, 1],
      [1, 1, 1],
    ]),
  ]);

  // Talk — 1.1s standing lip-flap, head nods, and gestures with matching hip/leg tracks
  const tmt = [0, 0.1375, 0.275, 0.4125, 0.55, 0.6875, 0.825, 0.9625, 1.1];
  const tbt = [0, 0.275, 0.55, 0.825, 1.1];
  const talk = new THREE.AnimationClip("Talk", 1.1, [
    vTrack("MouthPivot", "scale", tmt, [
      [1, 1, 1],
      [0.78, 3.8, 1],
      [1.05, 1, 1],
      [0.85, 3.0, 1],
      [1, 1.1, 1],
      [0.78, 3.9, 1],
      [1.05, 1.1, 1],
      [0.85, 2.8, 1],
      [1, 1, 1],
    ]),
    vTrack("LegL_Pivot", "position", [0, 1.1], [
      [-legX, 0.75, 0],
      [-legX, 0.75, 0],
    ]),
    vTrack("LegR_Pivot", "position", [0, 1.1], [
      [legX, 0.75, 0],
      [legX, 0.75, 0],
    ]),
    qTrack("HeadPivot", tbt, [
      [0.04, -0.14, -0.04],
      [0.16, 0.18, 0.06],
      [-0.04, 0.02, 0],
      [0.14, -0.18, -0.06],
      [0.04, -0.14, -0.04],
    ]),
    qTrack("ArmR_Pivot", tbt, [
      [-1.0, 0, 0.3],
      [-1.62, 0, 0.56],
      [-0.88, 0, 0.2],
      [-1.52, 0, 0.48],
      [-1.0, 0, 0.3],
    ]),
    qTrack("ArmL_Pivot", tbt, [
      [-0.5, 0, -0.22],
      [-1.12, 0, -0.44],
      [-0.42, 0, -0.16],
      [-0.95, 0, -0.38],
      [-0.5, 0, -0.22],
    ]),
    vTrack("Hips", "position", tbt, [
      [0, 0.75, 0],
      [0, 0.79, 0],
      [0, 0.755, 0],
      [0, 0.785, 0],
      [0, 0.75, 0],
    ]),
    qTrack("LegL_Pivot", [0, 1.1], [
      [0, 0, 0],
      [0, 0, 0],
    ]),
    qTrack("LegR_Pivot", [0, 1.1], [
      [0, 0, 0],
      [0, 0, 0],
    ]),
  ]);

  // Typing — 0.6s seated posture on the office chair with hands typing on the office laptop
  const ty = [0, 0.15, 0.3, 0.45, 0.6];
  const typing = new THREE.AnimationClip("Typing", 0.6, [
    vTrack("Hips", "position", [0, 0.3, 0.6], [
      [0, 0.48, -0.2],
      [0, 0.486, -0.2],
      [0, 0.48, -0.2],
    ]),
    vTrack("LegL_Pivot", "position", [0, 0.6], [
      [-legX, 0.48, -0.18],
      [-legX, 0.48, -0.18],
    ]),
    vTrack("LegR_Pivot", "position", [0, 0.6], [
      [legX, 0.48, -0.18],
      [legX, 0.48, -0.18],
    ]),
    qTrack("LegL_Pivot", [0, 0.6], [
      [-1.42, 0, 0],
      [-1.42, 0, 0],
    ]),
    qTrack("LegR_Pivot", [0, 0.6], [
      [-1.42, 0, 0],
      [-1.42, 0, 0],
    ]),
    qTrack("ArmL_Pivot", ty, [
      [-1.28, -0.15, 0.12],
      [-1.16, -0.15, 0.12],
      [-1.28, -0.15, 0.12],
      [-1.34, -0.15, 0.12],
      [-1.28, -0.15, 0.12],
    ]),
    qTrack("ArmR_Pivot", ty, [
      [-1.28, 0.15, -0.12],
      [-1.34, 0.15, -0.12],
      [-1.28, 0.15, -0.12],
      [-1.16, 0.15, -0.12],
      [-1.28, 0.15, -0.12],
    ]),
    qTrack("HeadPivot", [0, 0.3, 0.6], [
      [0.16, -0.04, 0],
      [0.18, 0.04, 0],
      [0.16, -0.04, 0],
    ]),
    vTrack("MouthPivot", "scale", [0, 0.6], [
      [1, 1, 1],
      [1, 1, 1],
    ]),
  ]);

  return [idle, walk, talk, typing];
}

function buildVoxelBotScene(variant) {
  const MAT = {
    Base: mat("Base", 0xffffff, true),
    Shirt: mat("Shirt", 0x3b82f6),
    Hair: mat("Hair", 0x3a2416),
    Tie: mat("Tie", 0xef4444),
  };

  // Collect boxes per pivot+material, then merge => one draw call per (pivot, material).
  const parts = new Map();
  const addBox = (pivot, matName, w, h, d, x, y, z, color = 0xffffff) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    if (matName === "Base") {
      const c = new THREE.Color(color);
      const n = g.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    }
    if (!parts.has(pivot)) parts.set(pivot, {});
    const p = parts.get(pivot);
    (p[matName] ??= []).push(g);
  };

  const isFem = variant === "feminine";
  const root = group("VoxelBot");
  const hips = group("Hips", 0, 0.75, 0);
  root.add(hips);

  if (isFem) {
    // Slimmer fitted blouse + flared A-line skirt + blouse bow tie
    addBox(hips, "Shirt", 0.44, 0.46, 0.28, 0, 0.34, 0);
    addBox(hips, "Base", 0.46, 0.08, 0.30, 0, 0.08, 0, C.skirt);
    addBox(hips, "Base", 0.50, 0.14, 0.34, 0, -0.02, 0, C.skirt);
    addBox(hips, "Base", 0.54, 0.10, 0.38, 0, -0.12, 0, C.skirt);
    addBox(hips, "Base", 0.24, 0.055, 0.04, 0, 0.545, 0.132, C.white);
    // Collar ribbon bow (uses Tie material so Tie colour picker tints it)
    addBox(hips, "Tie", 0.05, 0.05, 0.03, 0, 0.51, 0.156);
    addBox(hips, "Tie", 0.085, 0.06, 0.025, -0.06, 0.515, 0.152);
    addBox(hips, "Tie", 0.085, 0.06, 0.025, 0.06, 0.515, 0.152);
    addBox(hips, "Tie", 0.03, 0.11, 0.02, -0.025, 0.435, 0.15);
    addBox(hips, "Tie", 0.03, 0.11, 0.02, 0.025, 0.435, 0.15);
  } else {
    addBox(hips, "Shirt", 0.52, 0.56, 0.32, 0, 0.29, 0);
    addBox(hips, "Base", 0.53, 0.07, 0.33, 0, 0.03, 0, C.pants);
    addBox(hips, "Base", 0.26, 0.06, 0.04, 0, 0.54, 0.15, C.white);
    addBox(hips, "Tie", 0.08, 0.32, 0.02, 0, 0.36, 0.17);
  }

  const headPivot = group("HeadPivot", 0, 0.58, 0);
  hips.add(headPivot);

  if (isFem) {
    // Slightly softer head + long side locks, cascading back hair, ponytail & eyelash wings
    addBox(headPivot, "Base", 0.49, 0.46, 0.44, 0, 0.25, 0, C.skin);
    addBox(headPivot, "Hair", 0.54, 0.13, 0.49, 0, 0.51, -0.01);
    addBox(headPivot, "Hair", 0.24, 0.09, 0.06, -0.14, 0.44, 0.215);
    addBox(headPivot, "Hair", 0.22, 0.07, 0.06, 0.15, 0.45, 0.215);
    addBox(headPivot, "Hair", 0.09, 0.42, 0.24, -0.25, 0.24, -0.01);
    addBox(headPivot, "Hair", 0.09, 0.42, 0.24, 0.25, 0.24, -0.01);
    addBox(headPivot, "Hair", 0.54, 0.54, 0.11, 0, 0.19, -0.22);
    addBox(headPivot, "Hair", 0.22, 0.16, 0.12, 0, 0.34, -0.30);
    addBox(headPivot, "Hair", 0.18, 0.32, 0.11, 0, 0.14, -0.33);

    addBox(headPivot, "Base", 0.08, 0.105, 0.02, -0.115, 0.28, 0.225, C.eye);
    addBox(headPivot, "Base", 0.08, 0.105, 0.02, 0.115, 0.28, 0.225, C.eye);
    addBox(headPivot, "Base", 0.04, 0.03, 0.02, -0.165, 0.325, 0.225, C.eye);
    addBox(headPivot, "Base", 0.04, 0.03, 0.02, 0.165, 0.325, 0.225, C.eye);
    addBox(headPivot, "Base", 0.03, 0.03, 0.01, -0.10, 0.31, 0.237, C.white);
    addBox(headPivot, "Base", 0.03, 0.03, 0.01, 0.13, 0.31, 0.237, C.white);
    addBox(headPivot, "Base", 0.09, 0.045, 0.01, -0.175, 0.175, 0.225, C.cheek);
    addBox(headPivot, "Base", 0.09, 0.045, 0.01, 0.175, 0.175, 0.225, C.cheek);
  } else {
    addBox(headPivot, "Base", 0.52, 0.48, 0.46, 0, 0.25, 0, C.skin);
    addBox(headPivot, "Hair", 0.56, 0.14, 0.5, 0, 0.52, -0.01);
    addBox(headPivot, "Hair", 0.56, 0.34, 0.1, 0, 0.36, -0.22);
    addBox(headPivot, "Hair", 0.56, 0.08, 0.06, 0, 0.44, 0.22);
    addBox(headPivot, "Base", 0.08, 0.11, 0.02, -0.12, 0.28, 0.235, C.eye);
    addBox(headPivot, "Base", 0.08, 0.11, 0.02, 0.12, 0.28, 0.235, C.eye);
    addBox(headPivot, "Base", 0.03, 0.03, 0.01, -0.105, 0.31, 0.247, C.white);
    addBox(headPivot, "Base", 0.03, 0.03, 0.01, 0.135, 0.31, 0.247, C.white);
    addBox(headPivot, "Base", 0.08, 0.04, 0.01, -0.18, 0.18, 0.235, C.cheek);
    addBox(headPivot, "Base", 0.08, 0.04, 0.01, 0.18, 0.18, 0.235, C.cheek);
  }

  const mouthPivot = group("MouthPivot", 0, 0.13, isFem ? 0.226 : 0.236);
  headPivot.add(mouthPivot);
  addBox(
    mouthPivot,
    "Base",
    isFem ? 0.12 : 0.14,
    0.035,
    0.02,
    0,
    0,
    0,
    isFem ? C.lipRose : C.mouth,
  );

  for (const side of ["L", "R"]) {
    const s = side === "L" ? -1 : 1;
    const armX = isFem ? 0.29 * s : 0.34 * s;
    const a = group(`Arm${side}_Pivot`, armX, 0.52, 0);
    hips.add(a);
    addBox(
      a,
      "Shirt",
      isFem ? 0.13 : 0.15,
      isFem ? 0.40 : 0.42,
      isFem ? 0.15 : 0.17,
      0,
      -0.19,
      0,
    );
    addBox(
      a,
      "Base",
      isFem ? 0.12 : 0.14,
      isFem ? 0.11 : 0.12,
      isFem ? 0.13 : 0.15,
      0,
      -0.45,
      0,
      C.skin,
    );

    const legX = isFem ? 0.115 * s : 0.13 * s;
    const l = group(`Leg${side}_Pivot`, legX, 0.75, 0);
    root.add(l);
    addBox(
      l,
      "Base",
      isFem ? 0.17 : 0.2,
      0.6,
      isFem ? 0.19 : 0.22,
      0,
      -0.32,
      0,
      isFem ? C.skin : C.pants,
    );
    addBox(
      l,
      "Base",
      isFem ? 0.19 : 0.22,
      0.11,
      isFem ? 0.27 : 0.3,
      0,
      -0.68,
      0.04,
      C.shoe,
    );
  }

  for (const [pivot, mats] of parts) {
    for (const [matName, geos] of Object.entries(mats)) {
      const merged = mergeGeometries(geos);
      const mesh = new THREE.Mesh(merged, MAT[matName]);
      mesh.name = `${pivot.name}_${matName}`;
      pivot.add(mesh);
    }
  }

  const scene = new THREE.Scene();
  scene.add(root);

  let tris = 0;
  let draws = 0;
  root.traverse((o) => {
    if (o.isMesh) {
      draws++;
      tris += o.geometry.index.count / 3;
    }
  });

  return { scene, tris, draws };
}

function exportVariant(variant, outPath) {
  const { scene, tris, draws } = buildVoxelBotScene(variant);
  const animations = buildClips(variant);
  const exporter = new GLTFExporter();
  return new Promise((resolve, reject) => {
    exporter.parse(
      scene,
      (result) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, Buffer.from(result));
        console.log(
          `Wrote ${outPath} (${result.byteLength} bytes, ${tris} tris, ${draws} draw calls, variant=${variant}, clips: Idle, Walk, Talk, Typing)`,
        );
        resolve();
      },
      reject,
      { binary: true, animations },
    );
  });
}

const explicitOut = process.argv[2];
if (explicitOut) {
  const variant = process.argv[3] === "feminine" ? "feminine" : "default";
  await exportVariant(variant, path.resolve(explicitOut));
} else {
  await exportVariant("default", path.resolve("public/glb/voxel_bot.glb"));
  await exportVariant(
    "feminine",
    path.resolve("public/glb/voxel_bot_feminine.glb"),
  );
}
