// Проверяем контейнер ДО передачи GLTFLoader. Для автоматического запуска
// принимаем автономную анимацию с одним встроенным BIN, без сцены с ресурсами.
export const MAX_IDLE_BYTES = 8 * 1024 * 1024;

interface Motion {
  asset: { version: string };
  extensionsUsed: string[];
  extensions: { VRMC_vrm_animation: { humanoid: { humanBones: { hips: { node: number } } } } };
  nodes: { children?: number[] }[];
  scenes: { nodes: number[] }[];
  buffers: { byteLength: number }[];
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    sparse?: unknown;
  }[];
  animations: {
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { input: number; output: number; interpolation?: string }[];
  }[];
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsupported idle animation');
}

function index(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0;
}

export function validIdleVrma(data: Buffer): boolean {
  try {
    check(data.length <= MAX_IDLE_BYTES && data.readUInt32LE(0) === 0x46546c67);
    check(data.readUInt32LE(4) === 2 && data.readUInt32LE(8) === data.length);
    const length = data.readUInt32LE(12);
    check(length <= 512 * 1024 && length % 4 === 0 && data.readUInt32LE(16) === 0x4e4f534a);
    const bin = length + 20;
    const size = data.readUInt32LE(bin);
    check(data.readUInt32LE(bin + 4) === 0x004e4942 && bin + 8 + size === data.length);
    const doc: Motion = JSON.parse(data.toString('utf8', 20, bin), (key, value) => {
      // Включая экранированные ключи и вложенные расширения.
      check(key !== 'uri' && key !== 'url' && key !== '__proto__');
      if (typeof value === 'number') check(Number.isFinite(value));
      return value;
    });
    check(doc.asset.version === '2.0');
    check(Array.isArray(doc.extensionsUsed) && doc.extensionsUsed.includes('VRMC_vrm_animation'));
    check(doc.extensionsUsed.every((ext) => ext === 'VRMC_vrm_animation'));
    check(!('meshes' in doc || 'images' in doc || 'textures' in doc || 'skins' in doc));
    check(Array.isArray(doc.buffers) && doc.buffers.length === 1);
    const bytes = doc.buffers[0].byteLength;
    check(index(bytes) && bytes <= size && bytes > size - 4);

    // Верхняя граница на дерево, циклы, повторные ссылки и раздувание
    // небольшого файла в большое число дорожек на этапе привязки.
    check(Array.isArray(doc.nodes) && doc.nodes.length <= 512);
    check(Array.isArray(doc.scenes) && doc.scenes.length === 1);
    const seen = new Set<number>();
    const visit = (n: number): void => {
      check(index(n) && !seen.has(n) && doc.nodes[n]);
      seen.add(n);
      const children = doc.nodes[n].children ?? [];
      check(Array.isArray(children));
      children.forEach(visit);
    };
    doc.scenes[0].nodes.forEach(visit);
    check(seen.size === doc.nodes.length);
    check(seen.has(doc.extensions.VRMC_vrm_animation.humanoid.humanBones.hips.node));
    check(Array.isArray(doc.bufferViews) && Array.isArray(doc.accessors));
    for (const view of doc.bufferViews) {
      const offset = view.byteOffset ?? 0;
      check(view.buffer === 0 && index(offset) && index(view.byteLength));
      check(offset + view.byteLength <= bytes && !view.byteStride);
    }
    // У некоторых экспортёров остаются неиспользуемые аксессоры исходного меша.
    const checkTrack = (n: number, components: number): void => {
      const a = doc.accessors[n];
      const offset = a.byteOffset ?? 0;
      const view = doc.bufferViews[a.bufferView];
      check(index(a.bufferView) && !a.sparse && a.componentType === 5126);
      check(index(offset) && index(a.count) && a.count > 0);
      check(offset + 4 * components * a.count <= view.byteLength);
    };
    check(Array.isArray(doc.animations) && doc.animations.length === 1);
    const { channels, samplers } = doc.animations[0];
    check(Array.isArray(channels) && channels.length > 0 && channels.length <= 256);
    check(Array.isArray(samplers));
    let keys = 0;
    for (const { sampler, target } of channels) {
      check(index(sampler) && seen.has(target.node));
      const { input, output, interpolation = 'LINEAR' } = samplers[sampler];
      check(index(input) && index(output) && ['LINEAR', 'STEP'].includes(interpolation));
      const time = doc.accessors[input];
      const values = doc.accessors[output];
      check(time.type === 'SCALAR' && time.count === values.count);
      check(target.path === 'rotation' || target.path === 'translation');
      check(values.type === (target.path === 'rotation' ? 'VEC4' : 'VEC3'));
      checkTrack(input, 1);
      checkTrack(output, target.path === 'rotation' ? 4 : 3);
      keys += time.count;
      check(keys <= 500000);
    }
    return true;
  } catch {
    return false;
  }
}
