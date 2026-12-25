// Для каждой карточки аватара сохраняем один кадр PNG. Постоянная отрисовка
// десятков моделей быстро перегрузила бы CPU и GPU. Генератор
// поднимает временный WebGLRenderer теми же лоадерами, что и движок (KTX2 +
// meshopt + VRMLoaderPlugin), опускает руки из T-позы в естественную (слепок
// idle-позы движка), кадрирует бюст, рендерит один кадр в data URL и
// полностью себя уничтожает (никакого резидентного контекста).
//
// Используется при импорте загруженного аватара и лениво — для аватаров без .png.
// Им же сделано готовое превью дефолта resources/avatars/default.png.

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm';

/** Размер превью (портрет под карточку каталога). */
const THUMB_WIDTH = 320;
const THUMB_HEIGHT = 400;

interface ThumbnailOptions {
  width?: number;
  height?: number;
}

/**
 * Результат генерации превью. Имя из VRM-меты отсюда убрано: имя
 * аватара всегда берётся из имени файла — на живых моделях в мете сплошь
 * технические строки вместо человекочитаемого имени.
 */
export interface VrmThumbnail {
  /** PNG как data URL (`data:image/png;base64,...`). */
  dataUrl: string;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Сгенерировать PNG-превью VRM из байтов модели. Создаёт и уничтожает весь
 * GL-контекст за один вызов — вызывающему чистить нечего.
 */
export async function generateVrmThumbnail(
  data: ArrayBuffer | Uint8Array,
  options: ThumbnailOptions = {},
): Promise<VrmThumbnail> {
  const width = options.width ?? THUMB_WIDTH;
  const height = options.height ?? THUMB_HEIGHT;

  // Прозрачный фон: карточка сама задаёт подложку.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(25, width / height, 0.01, 100);

  // Свет: мягкий ambient + ключевой/заполняющий, чтобы лицо читалось.
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(0.5, 1.2, 1.5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.6);
  fill.position.set(-0.8, 0.5, 0.8);
  scene.add(fill);

  const ktx2Loader = new KTX2Loader().setTranscoderPath('./libs/basis/');
  ktx2Loader.detectSupport(renderer);
  const gltfLoader = new GLTFLoader();
  gltfLoader.setKTX2Loader(ktx2Loader);
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  gltfLoader.register((parser) => new VRMLoaderPlugin(parser));

  try {
    const arrayBuffer = data instanceof Uint8Array ? toArrayBuffer(data) : data;
    const gltf = await new Promise<GLTF>((resolve, reject) => {
      gltfLoader.parse(arrayBuffer, '', resolve, reject);
    });

    const vrm = (gltf.userData as { vrm?: VRM }).vrm;
    if (!vrm) throw new Error('Not a VRM model');

    const model = gltf.scene;
    VRMUtils.removeUnnecessaryVertices(model);
    VRMUtils.removeUnnecessaryJoints(model);
    VRMUtils.rotateVRM0(vrm); // VRM0 смотрит +Z — разворачиваем под -Z three.js
    scene.add(model);
    applyNaturalPose(vrm, model);
    vrm.update(0); // разносит нормализованную позу на raw-кости
    model.updateMatrixWorld(true);

    frameBust(camera, model, vrm);
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');

    VRMUtils.deepDispose(model);
    return { dataUrl };
  } finally {
    ktx2Loader.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** ArrayBuffer-срез из Uint8Array (учитывает byteOffset/length). */
function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

function getBone(vrm: VRM, ...names: VRMHumanBoneName[]): THREE.Object3D | null {
  for (const name of names) {
    const node = vrm.humanoid?.getNormalizedBoneNode(name);
    if (node) return node;
  }
  return null;
}

// Поза превью — значения от дефолтов config.idle.arms движка (обкатаны на живых
// моделях; тонкая подгонка зависит от рига — см. комментарий у idle.arms в
// avatar-engine.ts). Единственное осознанное отличие — dropGap ШИРЕ дефолта
// движка (0.2 против 0.12): в статичном кадре без микродвижения idle-угол
// читался «солдатиком с руками по швам».
const POSE = {
  dropGap: 0.2, // отступ руки от вертикали, рад
  forwardTilt: 0.1, // лёгкий вынос рук вперёд, рад
  upperTwist: 0.05, // доворот плеча вокруг вертикали, рад
  elbowBend: 0.05, // сгиб локтя, рад
  forearmTwist: -0.25, // твист предплечья (пронация), рад
};

/**
 * Опустить руки из T-позы в естественную — статичный слепок idle-позы движка
 * (та же кватернионная математика, что updateIdlePose в avatar-engine.ts, но
 * без sway/дыхания). Пишет НОРМАЛИЗОВАННЫЕ кости — вызывать до vrm.update(0).
 * Модель без костей рук молча остаётся в T-позе.
 */
function applyNaturalPose(vrm: VRM, model: THREE.Object3D): void {
  const leftUpper = getBone(vrm, 'leftUpperArm');
  const rightUpper = getBone(vrm, 'rightUpperArm');
  if (!leftUpper || !rightUpper) return;

  // В нормализованном пространстве руки T-позы направлены вдоль локального ±X;
  // опускание — поворот вокруг Z на ±(π/2 − dropGap). Калиброванный знак s —
  // чётность локальных осей (VRM0-повёрнутые vs VRM1-нативные): умножается на
  // ВСЕ X- и Z-компоненты эйлеров, не только на drop (как в updateIdlePose
  // движка; Y-компоненты от чётности не зависят).
  const s = detectArmDropSign(vrm, model);
  const drop = Math.PI / 2 - POSE.dropGap;

  leftUpper.quaternion.setFromEuler(
    new THREE.Euler(s * POSE.forwardTilt, -POSE.upperTwist, s * drop, 'XYZ'),
  );
  rightUpper.quaternion.setFromEuler(
    new THREE.Euler(s * POSE.forwardTilt, POSE.upperTwist, -s * drop, 'XYZ'),
  );

  // Lower arms: X — твист предплечья (крутит ладонь), Y — сгиб локтя.
  getBone(vrm, 'leftLowerArm')?.quaternion.setFromEuler(
    new THREE.Euler(s * POSE.forearmTwist, -POSE.elbowBend, 0, 'XYZ'),
  );
  getBone(vrm, 'rightLowerArm')?.quaternion.setFromEuler(
    new THREE.Euler(s * POSE.forearmTwist, POSE.elbowBend, 0, 'XYZ'),
  );
}

// Автокалибровка знака опускания руки (калька detectArmDropSign движка —
// снимает разницу VRM0/VRM1): малый тестовый поворот leftUpperArm по +Z →
// замер, опустился ли локоть (мировой Y leftLowerArm), поворот откатывается.
function detectArmDropSign(vrm: VRM, model: THREE.Object3D): number {
  const upperArm = getBone(vrm, 'leftUpperArm');
  const lowerArm = getBone(vrm, 'leftLowerArm');
  if (!upperArm || !lowerArm) return 1;

  model.updateMatrixWorld(true);
  const baseline = lowerArm.getWorldPosition(new THREE.Vector3());

  const saved = upperArm.quaternion.clone();
  upperArm.quaternion.multiply(
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.4, 'XYZ')),
  );
  upperArm.updateMatrixWorld(true);
  const after = lowerArm.getWorldPosition(new THREE.Vector3());

  upperArm.quaternion.copy(saved);
  upperArm.updateMatrixWorld(true);

  return after.y < baseline.y ? 1 : -1;
}

/**
 * Кадрирование бюста — упрощённая версия frameCamera из движка: фокус между
 * грудью и головой, дистанция под вертикальный/горизонтальный охват плеч.
 */
function frameBust(camera: THREE.PerspectiveCamera, model: THREE.Object3D, vrm: VRM): void {
  const box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  const focus = new THREE.Vector3(center.x, center.y + size.y * 0.18, center.z);
  let bustHeight = Math.max(size.y * 0.26, 0.32);
  let bustWidth = Math.max(size.x * 0.22, 0.24);

  const head = getBone(vrm, 'head');
  const chest = getBone(vrm, 'upperChest', 'chest', 'spine');
  if (head) {
    const headPos = head.getWorldPosition(new THREE.Vector3());
    if (chest) {
      const chestPos = chest.getWorldPosition(new THREE.Vector3());
      focus.copy(chestPos).lerp(headPos, 0.68);
      bustHeight = Math.max(headPos.distanceTo(chestPos) * 1.75, bustHeight);
    } else {
      focus.copy(headPos);
      focus.y -= Math.max(size.y * 0.05, 0.03);
    }
    const ls = getBone(vrm, 'leftShoulder', 'leftUpperArm');
    const rs = getBone(vrm, 'rightShoulder', 'rightUpperArm');
    if (ls && rs) {
      const lp = ls.getWorldPosition(new THREE.Vector3());
      const rp = rs.getWorldPosition(new THREE.Vector3());
      bustWidth = Math.max(lp.distanceTo(rp) * 1.3, bustHeight * 0.85, bustWidth);
    } else {
      bustWidth = Math.max(bustHeight * 0.82, bustWidth);
    }
  }

  const halfFovY = THREE.MathUtils.degToRad(camera.fov) * 0.5;
  const halfFovX = Math.atan(Math.tan(halfFovY) * camera.aspect);
  const distY = (bustHeight * 0.5) / Math.tan(halfFovY);
  const distX = (bustWidth * 0.5) / Math.tan(halfFovX);
  const dist = THREE.MathUtils.clamp(Math.max(distY, distX) * 2.2, 0.8, 5.0);

  // Направление «перед модели» — мировой forward (0,0,1) после rotateVRM0.
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(
    model.getWorldQuaternion(new THREE.Quaternion()),
  );
  if (forward.z < 0.25) forward.set(0, 0, 1);
  forward.normalize();

  camera.position
    .copy(focus)
    .addScaledVector(forward, dist)
    .addScaledVector(WORLD_UP, bustHeight * 0.05);
  camera.lookAt(focus);
  camera.near = 0.01;
  camera.far = Math.max(100, dist + size.length() * 2);
  camera.updateProjectionMatrix();
}
