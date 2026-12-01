"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  buildHumanAvatar,
  type AvatarAgent,
} from "@/components/office/avatar-mesh";
import {
  createBotGlbPool,
  resolveBotGlbUrl,
  type BotAnim,
  type BotGlbInstance,
} from "@/components/office/bot-glb";
import { resolveBotOutfitColors } from "@/lib/avatar";
import { useBotModelOverrides } from "@/lib/bot-models";

const PREVIEW_ANIMS: BotAnim[] = ["Idle", "Walk", "Talk", "Typing"];

/**
 * Live 3D character preview in `/agents`. Renders `voxel_bot.glb` (or the bot's
 * session-uploaded `.glb`) with real-time Shirt / Hair / Tie tinting and procedural
 * box fallback if the GLB cannot be loaded.
 */
export default function AvatarPreview({
  agent,
  style,
}: {
  agent: AvatarAgent;
  style?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const overrides = useBotModelOverrides();
  const override = overrides.get(agent.id);
  const modelUrl = resolveBotGlbUrl(agent, override?.url);
  const isCustom = Boolean(override);

  const [anim, setAnim] = useState<BotAnim>("Idle");
  const [modelStatus, setModelStatus] = useState<{
    mode: "glb" | "custom" | "fallback";
    error?: string;
  }>({ mode: "glb" });

  const stateRef = useRef({
    agent,
    style,
    anim,
    modelUrl,
    isCustom,
  });

  const syncAppearanceRef = useRef<(() => void) | null>(null);
  const loadModelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stateRef.current = { agent, style, anim, modelUrl, isCustom };
  });

  useEffect(() => {
    const container = host.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
      });
    } catch {
      container.textContent =
        "3D preview needs WebGL. Your portrait still shows the selected look.";
      return;
    }

    container.replaceChildren(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.setSize(160, 192, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(
      -0.96,
      0.96,
      1.12,
      -1.12,
      0.1,
      20,
    );
    camera.position.set(1.9, 1.85, 5);
    camera.lookAt(0, 0.96, 0);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xc5d7d0, 2.0));
    const key = new THREE.DirectionalLight(0xfff3df, 2.1);
    key.position.set(3, 5, 4);
    scene.add(key);

    const root = new THREE.Group();
    const fallbackGroup = new THREE.Group();
    root.add(fallbackGroup);
    scene.add(root);

    const boxGeo = new THREE.BoxGeometry();
    const fallbackMats = new Map<number, THREE.MeshStandardMaterial>();
    const pool = createBotGlbPool();
    let glbInstance: BotGlbInstance | null = null;
    let loadedUrl = "";
    let requestToken = 0;
    let disposed = false;
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const rebuildFallback = () => {
      const { agent: a, style: s } = stateRef.current;
      fallbackGroup.clear();
      buildHumanAvatar(fallbackGroup, a, s, (parent, w, h, d, color, x, y, z) => {
        if (!fallbackMats.has(color)) {
          fallbackMats.set(
            color,
            new THREE.MeshStandardMaterial({ color, roughness: 0.88 }),
          );
        }
        const mesh = new THREE.Mesh(boxGeo, fallbackMats.get(color));
        mesh.scale.set(w, h, d);
        mesh.position.set(x, y, z);
        parent.add(mesh);
      });
    };

    const loadCurrentModel = () => {
      const {
        agent: a,
        style: s,
        modelUrl: nextUrl,
        isCustom: nextIsCustom,
      } = stateRef.current;
      const keyStr = `${nextUrl}|${a.isOwner ? "1" : "0"}|${a.tier}|${a.gender}`;
      if (loadedUrl === keyStr && glbInstance) {
        glbInstance.applyColors(resolveBotOutfitColors(a, s));
        return;
      }
      loadedUrl = keyStr;
      const token = ++requestToken;

      if (glbInstance) {
        root.remove(glbInstance.root);
        glbInstance.disposeInstance();
        glbInstance = null;
      }
      rebuildFallback();
      fallbackGroup.visible = true;

      const colors = resolveBotOutfitColors(a, s);
      void pool
        .instantiate({
          url: nextUrl,
          isCustom: nextIsCustom,
          agent: a,
          colors,
          phase: 0,
        })
        .then((inst) => {
          if (disposed || token !== requestToken) {
            inst.disposeInstance();
            return;
          }
          glbInstance = inst;
          fallbackGroup.visible = false;
          root.add(inst.root);
          inst.applyColors(
            resolveBotOutfitColors(stateRef.current.agent, stateRef.current.style),
          );
          inst.update(
            stateRef.current.anim,
            0,
            1,
            reducedMotion && stateRef.current.anim === "Idle",
          );
          setModelStatus({ mode: nextIsCustom ? "custom" : "glb" });
          renderer.render(scene, camera);
        })
        .catch((err) => {
          if (disposed || token !== requestToken) return;
          const msg =
            err instanceof Error ? err.message : "Could not load 3D model.";
          setModelStatus({ mode: "fallback", error: nextIsCustom ? msg : undefined });
          renderer.render(scene, camera);
        });
    };

    syncAppearanceRef.current = () => {
      const { agent: a, style: s, anim: currentAnim } = stateRef.current;
      rebuildFallback();
      if (glbInstance) {
        glbInstance.applyColors(resolveBotOutfitColors(a, s));
        glbInstance.update(
          currentAnim,
          0,
          1,
          reducedMotion && currentAnim === "Idle",
        );
      }
      renderer.render(scene, camera);
    };

    loadModelRef.current = loadCurrentModel;
    loadCurrentModel();

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const activeAnim = stateRef.current.anim;
      const damp = reducedMotion && activeAnim === "Idle";
      if (glbInstance) {
        glbInstance.update(activeAnim, dt, 1, damp);
      } else if (!damp && activeAnim === "Walk") {
        fallbackGroup.position.y = Math.abs(Math.sin(now * 0.009)) * 0.05;
      } else {
        fallbackGroup.position.y = 0;
      }
      renderer.render(scene, camera);
    };

    raf = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      syncAppearanceRef.current = null;
      loadModelRef.current = null;
      glbInstance?.disposeInstance();
      pool.dispose();
      boxGeo.dispose();
      fallbackMats.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    loadModelRef.current?.();
  }, [modelUrl, isCustom, agent.isOwner, agent.tier, agent.gender]);

  useEffect(() => {
    syncAppearanceRef.current?.();
  }, [agent, style, anim]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div
        ref={host}
        className="h-44 w-36 overflow-hidden rounded-xl bg-paper ring-1 ring-line ring-inset"
        aria-label="Voxel appearance preview"
        role="img"
      />
      <div
        className="grid w-36 grid-cols-2 gap-1"
        role="group"
        aria-label="Preview animation"
      >
        {PREVIEW_ANIMS.map((clip) => (
          <button
            key={clip}
            type="button"
            onClick={() => setAnim(clip)}
            aria-pressed={anim === clip}
            className={`min-h-7 rounded-md px-1.5 text-[11px] font-semibold transition-colors ${
              anim === clip
                ? "bg-ink text-on-ink"
                : "border border-line bg-surface text-ink-2 hover:bg-paper hover:text-ink"
            }`}
          >
            {clip}
          </button>
        ))}
      </div>
      {modelStatus.mode === "fallback" && modelStatus.error && (
        <p className="max-w-36 text-center text-[11px] text-clay-800">
          Could not parse custom GLB — showing fallback.
        </p>
      )}
    </div>
  );
}
