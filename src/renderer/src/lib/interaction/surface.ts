import {
  DataTexture,
  type Material,
  type Mesh,
  MeshBasicMaterial,
  type Object3D,
  type PerspectiveCamera,
  type Skeleton,
  type SkinnedMesh,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import type { Humanoid } from '../gestures/rig';
import { limbOf, LIMBS, type Limb, type ScreenPoint } from './target';

// Один тексель на кость. Четыре канала соответствуют LIMBS. Вес на
// поверхности интерполирует тот же GPU, который деформирует сетку.
function boneLabels(skeleton: Skeleton, human: Humanoid): DataTexture {
  const data = new Uint8Array(skeleton.bones.length * 4);
  skeleton.bones.forEach((bone, index) => {
    const name = limbOf(bone, human);
    if (name) data[4 * index + LIMBS.indexOf(name)] = 255;
  });
  const texture = new DataTexture(data, skeleton.bones.length, 1);
  texture.needsUpdate = true;
  return texture;
}

// Оставляем штатные морфы, скиннинг, UV и проверку прозрачности Three.
// После отсечения прозрачных фрагментов пишем глубину в RGB, цель в A.
// 0 — фон, 1 — остальной силуэт. При спорных весах окно можно перенести.
function labelMaterial(source: Material, labels?: DataTexture): MeshBasicMaterial {
  const original = source as MeshBasicMaterial;
  const material = new MeshBasicMaterial({
    side: original.side,
    map: original.map ?? null,
    alphaMap: original.alphaMap ?? null,
    alphaTest: Math.max(original.alphaTest, 17 / 255),
    toneMapped: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.boneLabels = { value: labels };
    const vertex = `
      uniform highp sampler2D boneLabels;
      varying vec4 limbWeights;
    `;
    const fragment = `
      #include <packing>
      varying vec4 limbWeights;
    `;
    shader.vertexShader = (vertex + shader.vertexShader).replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
      limbWeights = vec4(0.0);
      #ifdef USE_SKINNING
        for (int i = 0; i < 4; i++) {
          limbWeights += skinWeight[i] * texelFetch(boneLabels, ivec2(int(skinIndex[i]), 0), 0);
        }
      #endif`,
    );
    shader.fragmentShader = (fragment + shader.fragmentShader).replace(
      '#include <alphatest_fragment>',
      `#include <alphatest_fragment>
      float id = 1.0;
      for (int i = 0; i < 4; i++) {
        if (limbWeights[i] > 0.5) id = float(i + 2);
      }
      gl_FragColor = vec4(packDepthToRGB(gl_FragCoord.z), id / 255.0);
      return;`,
    );
  };
  return material;
}

interface Draw {
  mesh: Mesh;
  original: Material | Material[];
  labels: Material | Material[];
}

export class VisibleSurface {
  private target = new WebGLRenderTarget(1, 1);
  private bytes = new Uint8Array(4);
  private draws: Draw[] = [];
  private textures = new Map<Skeleton, DataTexture>();
  private materials = new Map<MeshBasicMaterial, Material>();

  constructor(
    private model: Object3D,
    human: Humanoid,
  ) {
    model.traverse((node) => {
      const mesh = node as SkinnedMesh;
      if (!mesh.isMesh) return;
      const skeleton = mesh.isSkinnedMesh ? mesh.skeleton : undefined;
      if (skeleton && !this.textures.has(skeleton)) {
        this.textures.set(skeleton, boneLabels(skeleton, human));
      }
      const texture = skeleton && this.textures.get(skeleton);
      const label = (source: Material): MeshBasicMaterial => {
        const material = labelMaterial(source, texture);
        this.materials.set(material, source);
        return material;
      };
      const original = mesh.material;
      const labels = Array.isArray(original) ? original.map(label) : label(original);
      this.draws.push({ mesh, original, labels });
    });
  }

  private withLabels<T>(renderer: WebGLRenderer, run: () => T): T {
    const previous = renderer.getRenderTarget();
    try {
      for (const [material, source] of this.materials) {
        material.opacity = source.opacity;
        material.visible = source.visible && !('isOutline' in source && source.isOutline);
      }
      for (const draw of this.draws) draw.mesh.material = draw.labels;
      renderer.setRenderTarget(this.target);
      return run();
    } finally {
      for (const draw of this.draws) draw.mesh.material = draw.original;
      renderer.setRenderTarget(previous);
    }
  }

  // Запускаем компиляцию при показе модели. Материалы сцены нужно вернуть
  // синхронно, до следующего кадра, независимо от готовности шейдеров.
  prepare(renderer: WebGLRenderer, camera: PerspectiveCamera): void {
    this.withLabels(renderer, () => renderer.compile(this.model, camera));
  }

  // Только при нажатии. В отличие от постоянного чтения альфы, здесь
  // нужен ответ до первого движения, пока показанная поза ещё на риге.
  at(
    renderer: WebGLRenderer,
    camera: PerspectiveCamera,
    pixel: ScreenPoint,
  ): { name: Limb | 'window'; world: Vector3 } | null {
    const { drawingBufferWidth: w, drawingBufferHeight: h } = renderer.getContext();
    const pick = camera.clone();
    pick.setViewOffset(w, h, pixel.x, h - 1 - pixel.y, 1, 1);
    // У реального буфера после округления pixelRatio бывает иной aspect.
    pick.aspect = camera.aspect;
    pick.updateProjectionMatrix();
    this.withLabels(renderer, () => {
      renderer.render(this.model, pick);
      this.bytes.fill(0);
      renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, this.bytes);
    });
    const [r, g, b, id] = this.bytes;
    if (!id) return null;
    // Обратное преобразование packDepthToRGB из three r170.
    const depth = (r * 256 + g + b / 255) / 65536;
    const world = new Vector3(0, 0, 2 * depth - 1).unproject(pick);
    return { name: LIMBS[id - 2] ?? 'window', world };
  }

  dispose(): void {
    for (const material of this.materials.keys()) material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
    this.target.dispose();
  }
}
