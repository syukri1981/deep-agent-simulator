import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  ANIM_ORDER,
  CLIP_PATTERNS,
  DEFAULT_BOT_GLB_URL,
  FEMININE_BOT_GLB_URL,
  computeAnimTimeScale,
  matchBotClips,
  resolveActivityAnim,
  resolveBotGlbUrl,
  type BotAnim,
} from "@/lib/bot-anim";
import type { AgentDTO } from "@/lib/types";

export {
  CLIP_PATTERNS,
  DEFAULT_BOT_GLB_URL,
  FEMININE_BOT_GLB_URL,
  computeAnimTimeScale,
  matchBotClips,
  resolveActivityAnim,
  resolveBotGlbUrl,
  type BotAnim,
};

const sharedArrayBuffers = new Map<string, Promise<ArrayBuffer>>();

function fetchGlbArrayBuffer(url: string): Promise<ArrayBuffer> {
  // Always read blob: URLs fresh (they live in RAM and can be revoked); cache static assets.
  if (url.startsWith("blob:")) {
    return fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Failed to read GLB (${res.status})`);
      return res.arrayBuffer();
    });
  }
  let cached = sharedArrayBuffers.get(url);
  if (!cached) {
    cached = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);
        return res.arrayBuffer();
      })
      .catch((err) => {
        sharedArrayBuffers.delete(url);
        throw err;
      });
    sharedArrayBuffers.set(url, cached);
  }
  return cached;
}

function parseGlbBuffer(buffer: ArrayBuffer): Promise<GLTF> {
  const loader = new GLTFLoader();
  // Copy slice so GLTFLoader never detaches a cached ArrayBuffer if workers transfer buffers.
  const copy = buffer.slice(0);
  return new Promise((resolve, reject) => {
    loader.parse(copy, "", resolve, reject);
  });
}

function attachRoleCues(
  wrapper: THREE.Group,
  modelRoot: THREE.Object3D,
  agent: Pick<AgentDTO, "isOwner" | "tier"> & { gender?: string },
  bounds: THREE.Box3,
  cueMaterials: THREE.Material[],
) {
  if (!agent.isOwner && agent.tier !== "security" && agent.tier !== "concierge") {
    return;
  }

  const headPivot = modelRoot.getObjectByName("HeadPivot");
  const hipsPivot = modelRoot.getObjectByName("Hips");
  const hasNamedRig = Boolean(headPivot && hipsPivot);
  const isFem = agent.gender === "feminine";

  const makeMat = (color: number, roughness = 0.72, metalness = 0.08) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    cueMaterials.push(m);
    return m;
  };
  const addPart = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };

  if (agent.tier === "security") {
    const capMat = makeMat(0x26334d, 0.85, 0);
    const badgeMat = makeMat(0xe2c15a, 0.35, 0.45);
    if (hasNamedRig && headPivot && hipsPivot) {
      addPart(headPivot, isFem ? 0.56 : 0.58, 0.11, 0.52, capMat, 0, 0.59, -0.01);
      addPart(headPivot, isFem ? 0.56 : 0.58, 0.04, 0.2, capMat, 0, 0.545, 0.26);
      addPart(hipsPivot, 0.09, 0.1, 0.025, badgeMat, isFem ? 0.125 : 0.15, 0.41, isFem ? 0.15 : 0.168);
    } else {
      const h = Math.max(1, bounds.max.y - bounds.min.y);
      addPart(wrapper, 0.44, 0.095, 0.36, capMat, 0, bounds.max.y + 0.03, -0.01);
      addPart(wrapper, 0.45, 0.035, 0.18, capMat, 0, bounds.max.y - 0.01, 0.16);
      addPart(wrapper, 0.085, 0.095, 0.025, badgeMat, 0.14, h * 0.64, Math.max(0.14, bounds.max.z * 0.92));
    }
  }

  if (agent.tier === "concierge") {
    const bandMat = makeMat(0x64e3b6, 0.7, 0);
    if (hasNamedRig && headPivot) {
      addPart(headPivot, isFem ? 0.565 : 0.585, 0.065, isFem ? 0.48 : 0.49, bandMat, 0, 0.45, 0);
    } else {
      const h = Math.max(1, bounds.max.y - bounds.min.y);
      addPart(wrapper, 0.5, 0.055, 0.44, bandMat, 0, h * 0.86, 0);
    }
  }

  if (agent.isOwner) {
    const haloMat = makeMat(0xe4bb52, 0.32, 0.45);
    const haloY = hasNamedRig ? 0.7 : bounds.max.y + 0.11;
    const parent = hasNamedRig && headPivot ? headPivot : wrapper;
    for (const side of [-1, 1]) {
      addPart(parent, 0.42, 0.032, 0.032, haloMat, 0, haloY, side * 0.16);
      addPart(parent, 0.032, 0.032, 0.32, haloMat, side * 0.194, haloY, 0);
    }
  }
}

export interface BotGlbInstance {
  root: THREE.Group;
  url: string;
  isCustom: boolean;
  matchedClipNames: Partial<Record<BotAnim, string>>;
  applyColors(colors: { shirt: string; hair: string; tie: string }): void;
  update(anim: BotAnim, dt: number, timeScale: number, reducedMotion: boolean): void;
  /** Cleans up mixer & per-instance cloned materials when swapping a single bot before scene teardown. */
  disposeInstance(): void;
}

export interface BotGlbPool {
  instantiate(opts: {
    url: string;
    isCustom: boolean;
    agent: Pick<AgentDTO, "isOwner" | "tier"> & { gender?: string };
    colors: { shirt: string; hair: string; tie: string };
    phase: number;
  }): Promise<BotGlbInstance>;
  dispose(): void;
}

export function createBotGlbPool(): BotGlbPool {
  const templates = new Map<string, Promise<GLTF>>();
  let poolDisposed = false;

  const loadTemplate = (url: string): Promise<GLTF> => {
    let entry = templates.get(url);
    if (!entry) {
      entry = fetchGlbArrayBuffer(url)
        .then((buf) => parseGlbBuffer(buf))
        .catch((err) => {
          templates.delete(url);
          throw err;
        });
      templates.set(url, entry);
    }
    return entry;
  };

  return {
    async instantiate({ url, isCustom, agent, colors, phase }) {
      const gltf = await loadTemplate(url);
      if (poolDisposed) {
        throw new Error("Bot GLB pool disposed during load.");
      }

      const wrapper = new THREE.Group();
      const modelRoot = SkeletonUtils.clone(gltf.scene);
      wrapper.add(modelRoot);

      const shirtMats: THREE.MeshStandardMaterial[] = [];
      const hairMats: THREE.MeshStandardMaterial[] = [];
      const tieMats: THREE.MeshStandardMaterial[] = [];
      const clonedPerSource = new Map<THREE.Material, THREE.Material>();
      const cueMaterials: THREE.Material[] = [];

      modelRoot.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const mapSlot = (source: THREE.Material): THREE.Material => {
          const name = (source.name || "").trim().toLowerCase();
          if (name !== "shirt" && name !== "hair" && name !== "tie") return source;
          let cloned = clonedPerSource.get(source);
          if (!cloned) {
            cloned = source.clone();
            clonedPerSource.set(source, cloned);
            const std = cloned as THREE.MeshStandardMaterial;
            if (std.color) {
              if (name === "shirt") shirtMats.push(std);
              else if (name === "hair") hairMats.push(std);
              else if (name === "tie") tieMats.push(std);
            }
          }
          return cloned;
        };

        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(mapSlot);
        } else if (mesh.material) {
          mesh.material = mapSlot(mesh.material);
        }
      });

      const applyColors = (next: { shirt: string; hair: string; tie: string }) => {
        for (const m of shirtMats) m.color.set(next.shirt);
        for (const m of hairMats) m.color.set(next.hair);
        for (const m of tieMats) m.color.set(next.tie);
      };
      applyColors(colors);

      modelRoot.updateMatrixWorld(true);
      const rawBox = new THREE.Box3().setFromObject(modelRoot);
      const rawSize = rawBox.getSize(new THREE.Vector3());

      if (isCustom) {
        if (rawSize.y > 1e-4) {
          modelRoot.scale.multiplyScalar(1.6 / rawSize.y);
        }
        modelRoot.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(modelRoot);
        const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
        modelRoot.position.set(
          modelRoot.position.x - scaledCenter.x,
          modelRoot.position.y - scaledBox.min.y,
          modelRoot.position.z - scaledCenter.z,
        );
      } else {
        if (rawSize.y > 1e-4 && (rawSize.y < 1 || rawSize.y > 2.5)) {
          modelRoot.scale.multiplyScalar(1.6 / rawSize.y);
        }
        modelRoot.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(modelRoot);
        if (Math.abs(scaledBox.min.y) > 0.02) {
          modelRoot.position.y -= scaledBox.min.y;
        }
      }

      wrapper.updateMatrixWorld(true);
      const finalBox = new THREE.Box3().setFromObject(wrapper);
      attachRoleCues(wrapper, modelRoot, agent, finalBox, cueMaterials);

      const clips = matchBotClips(gltf.animations);
      const matchedClipNames: Partial<Record<BotAnim, string>> = {};
      for (const anim of ANIM_ORDER) {
        const c = clips[anim];
        if (c) matchedClipNames[anim] = c.name;
      }

      const mixer = new THREE.AnimationMixer(modelRoot);
      const actions = new Map<THREE.AnimationClip, THREE.AnimationAction>();
      const actionFor = (clip: THREE.AnimationClip | undefined) => {
        if (!clip) return null;
        let action = actions.get(clip);
        if (!action) {
          action = mixer.clipAction(clip);
          actions.set(clip, action);
        }
        return action;
      };

      let currentAnim: BotAnim | null = null;
      let currentAction: THREE.AnimationAction | null = null;

      const setAnim = (next: BotAnim, instant: boolean) => {
        const clip = clips[next];
        const nextAction = actionFor(clip);
        if (!nextAction) {
          currentAnim = next;
          return;
        }
        if (next === currentAnim && nextAction === currentAction) return;
        currentAnim = next;
        if (nextAction === currentAction) return;

        const prev = currentAction;
        currentAction = nextAction;

        const fade = instant ? 0 : 0.2;
        const dur = Math.max(0.1, nextAction.getClip().duration);
        nextAction.reset().stopFading();
        nextAction.time = instant ? 0 : (Math.abs(phase) * 0.37) % dur;
        nextAction.setEffectiveTimeScale(1).setEffectiveWeight(1);
        if (fade > 0) nextAction.fadeIn(fade);
        nextAction.play();
        if (prev && prev !== nextAction) {
          if (fade > 0) prev.fadeOut(fade);
          else prev.stop();
        }
      };

      setAnim("Idle", true);
      mixer.update(0);

      return {
        root: wrapper,
        url,
        isCustom,
        matchedClipNames,
        applyColors,
        update(anim, dt, timeScale, reducedMotion) {
          setAnim(anim, reducedMotion);
          if (currentAction) {
            const effectiveScale =
              timeScale <= 0
                ? 0
                : reducedMotion
                  ? anim === "Idle"
                    ? 0
                    : Math.min(0.45, Math.max(0.25, timeScale * 0.45))
                  : timeScale;
            currentAction.setEffectiveTimeScale(effectiveScale);
          }
          mixer.update(dt);
        },
        disposeInstance() {
          mixer.stopAllAction();
          for (const mat of clonedPerSource.values()) mat.dispose();
          for (const mat of cueMaterials) mat.dispose();
          wrapper.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh && cueMaterials.includes(mesh.material as THREE.Material)) {
              mesh.geometry.dispose();
            }
          });
        },
      };
    },

    dispose() {
      poolDisposed = true;
      templates.clear();
    },
  };
}
