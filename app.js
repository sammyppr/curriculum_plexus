import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 分野ごとのカラーパレット（黒背景に映えるネオン〜パステル発光系）
const FIELD_COLORS = {
  情報: '#38bdf8',
  グラフィック: '#f472b6',
  映像: '#a78bfa',
  造形: '#fb923c',
  知識: '#34d399',
};

const FIELD_ORDER = ['情報', 'グラフィック', '映像', '造形', '知識'];
const REQUIREMENT_ORDER = ['必修', '推奨', '一般', '人間文化基礎科目'];
const QUALIFICATION_ORDER = ['学芸員資格', '司書資格'];

const TAG_GROUPS = [
  { key: 'requirement', label: '区分', values: REQUIREMENT_ORDER, format: (v) => v },
  { key: 'year', label: '学年', values: [1, 2, 3, 4], format: (v) => `${v}年` },
  { key: 'field', label: '分野', values: FIELD_ORDER, format: (v) => v, colored: true },
  { key: 'type', label: '形式', values: ['演習', '講義'], format: (v) => v },
  { key: 'term', label: '開講時期', values: ['前期', '後期', '通年'], format: (v) => v },
  { key: 'qualifications', label: '資格', values: QUALIFICATION_ORDER, format: (v) => v, isArray: true, qualified: true },
];

const DEFAULT_CAMERA_POS = new THREE.Vector3(0, 38, 178);
const DEFAULT_TARGET = new THREE.Vector3(0, 0, 0);

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// アプリ状態
const state = {
  courses: [],
  courseById: new Map(),
  nodes: [], // { course, index, color, baseDir, currentPos, targetPos, sphere, glow, coreScale, isMatch, matchRatio, opacity, currentOpacity }
  allPairs: [], // { a, b, shared }
  relatedPairs: [], // { a, b }
  sharedEdges: [], // filtered by threshold
  selectedTags: {
    requirement: new Set(),
    year: new Set(),
    field: new Set(),
    type: new Set(),
    term: new Set(),
    qualifications: new Set(),
  },
  filterMode: 'and', // 'and' (group AND, intra OR) | 'or' (any OR)
  searchQuery: '',
  edgeThreshold: 4,
  showRelatedEdges: true,
  autoRotate: !reducedMotion,
  viewMode: '3d', // '3d' | '2d'
  axis2D: 'field', // 'field' | 'requirement'
  grid2D: null, // { colLabels, rowLabels, colWidth, rowHeight, startX, startY, totalW, totalH }
  hoveredIndex: -1,
  selectedIndex: -1,
  cameraLerpTarget: null, // { pos: Vector3, target: Vector3 }
  pointerDownPos: null,
  dragging: false,
  toastTimer: null,
};

// DOM要素
const dom = {
  sceneContainer: document.getElementById('scene-container'),
  labelCanvas: document.getElementById('label-canvas'),
  view3DBtn: document.getElementById('view-3d-btn'),
  view2DBtn: document.getElementById('view-2d-btn'),
  axis2DWrap: document.getElementById('axis-2d-wrap'),
  axisFieldBtn: document.getElementById('axis-field-btn'),
  axisRequirementBtn: document.getElementById('axis-requirement-btn'),
  hintText: document.getElementById('hint-text'),
  controlPanel: document.getElementById('control-panel'),
  togglePanelBtn: document.getElementById('toggle-panel-btn'),
  matchCountNum: document.getElementById('match-count-num'),
  totalCountNum: document.getElementById('total-count-num'),
  clearTagsBtn: document.getElementById('clear-tags-btn'),
  resetViewBtn: document.getElementById('reset-view-btn'),
  searchInput: document.getElementById('search-input'),
  modeAndBtn: document.getElementById('mode-and'),
  modeOrBtn: document.getElementById('mode-or'),
  tagGroups: document.getElementById('tag-groups'),
  thresholdSlider: document.getElementById('threshold-slider'),
  thresholdValue: document.getElementById('threshold-value'),
  edgeCountNum: document.getElementById('edge-count-num'),
  toggleRelatedEdges: document.getElementById('toggle-related-edges'),
  toggleAutorotate: document.getElementById('toggle-autorotate'),
  fieldLegend: document.getElementById('field-legend'),
  detailPanel: document.getElementById('detail-panel'),
  detailAccent: document.getElementById('detail-accent'),
  detailId: document.getElementById('detail-id'),
  detailTitle: document.getElementById('detail-title'),
  detailTags: document.getElementById('detail-tags'),
  detailCredits: document.getElementById('detail-credits'),
  detailImportance: document.getElementById('detail-importance'),
  detailImportanceBar: document.getElementById('detail-importance-bar'),
  detailImportanceBarWrap: document.getElementById('detail-importance-bar-wrap'),
  detailSummary: document.getElementById('detail-summary'),
  detailRelated: document.getElementById('detail-related'),
  closeDetailBtn: document.getElementById('close-detail-btn'),
  statusToast: document.getElementById('status-toast'),
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingMessage: document.getElementById('loading-message'),
  errorDetail: document.getElementById('error-detail'),
};

const labelCtx = dom.labelCanvas.getContext('2d');

// Three.js オブジェクト
let renderer, scene, camera, controls;
let nodeGroup, pickableMeshes = [];
let sharedLineMesh, sharedLineGeo, sharedPositions, sharedColors;
let relatedLineMesh, relatedLineGeo, relatedPositions, relatedColors;
let starField, coreGuideRing, outerGuideRing;
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2(-10, -10);
const tmpVec = new THREE.Vector3();
const tmpColor = new THREE.Color();
const tmpColorB = new THREE.Color();
const highlightColor = new THREE.Color('#ffffff');
const relatedColor = new THREE.Color('#fde047');

let lastTime = performance.now();

// グロー用のラジアルグラデーションテクスチャを作成
function createGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.22, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.2)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

// 科目が指定タグ値を持つか判定（資格など配列型にも対応）
function courseHasTag(course, groupKey, value) {
  if (groupKey === 'qualifications') {
    return Array.isArray(course.qualifications) && course.qualifications.includes(value);
  }
  return course[groupKey] === value;
}

// 2科目の共通タグ数を計算（区分, 学年, 分野, 形式, 開講時期, 資格）
function countSharedTags(a, b) {
  let count = 0;
  if (a.requirement === b.requirement) count += 1;
  if (a.year === b.year) count += 1;
  if (a.field === b.field) count += 1;
  if (a.type === b.type) count += 1;
  if (a.term === b.term) count += 1;
  const qa = Array.isArray(a.qualifications) ? a.qualifications : [];
  const qb = Array.isArray(b.qualifications) ? b.qualifications : [];
  for (const q of qa) {
    if (qb.includes(q)) count += 1;
  }
  return count;
}

function hasActiveFilter() {
  if (state.searchQuery.trim().length > 0) return true;
  return TAG_GROUPS.some((g) => state.selectedTags[g.key].size > 0);
}

// 起動処理
async function init() {
  dom.toggleAutorotate.checked = state.autoRotate;
  try {
    const res = await fetch('./data.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: data.json の取得に失敗しました`);
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.courses)) {
      throw new Error('data.json の形式が正しくありません（courses 配列が見つかりません）');
    }

    state.courses = data.courses;
    state.courses.forEach((c, i) => state.courseById.set(c.id, i));
    dom.totalCountNum.textContent = String(state.courses.length);

    buildUI();
    initThree();
    buildGraphData();
    buildNodes();
    rebuildSharedEdgeGeometry();
    rebuildRelatedEdgeGeometry();
    applyFilterAndLayout(true);
    bindEvents();

    dom.loadingOverlay.hidden = true;
    animate(performance.now());
  } catch (err) {
    console.error(err);
    const card = dom.loadingOverlay.querySelector('.overlay-card');
    card.classList.add('is-error');
    dom.loadingMessage.textContent = 'data.json を読み込めませんでした';
    dom.errorDetail.hidden = false;
    dom.errorDetail.innerHTML = `
      <div>ブラウザのセキュリティ制限により、HTMLファイルを直接開いた（<code>file://</code>）状態では <code>data.json</code> を読み込めない場合があります。</div>
      <div style="margin-top:8px;">このフォルダでローカルサーバーを起動してからアクセスしてください：</div>
      <div style="margin-top:6px;"><code>python3 -m http.server 8000</code></div>
      <div style="margin-top:6px;">起動後、<code>http://localhost:8000/</code> を開いてください。</div>
      <div style="margin-top:10px;color:#fca5a5;">詳細: ${escapeHtml(err.message)}</div>
    `;
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

// UI生成
function buildUI() {
  // タグボタン群
  dom.tagGroups.innerHTML = '';
  for (const group of TAG_GROUPS) {
    const section = document.createElement('section');
    const heading = document.createElement('h2');
    heading.className = 'tag-group-title';
    heading.textContent = group.label;
    section.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'tag-list';

    for (const val of group.values) {
      const count = state.courses.filter((c) => courseHasTag(c, group.key, val)).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-btn';
      btn.dataset.group = group.key;
      btn.dataset.value = String(val);
      btn.setAttribute('aria-pressed', 'false');

      if (group.colored) {
        const hex = FIELD_COLORS[val] || '#38bdf8';
        btn.style.setProperty('--tag-active-border', hex);
        btn.style.setProperty('--tag-active-bg', hexToRgba(hex, 0.24));
        btn.style.setProperty('--tag-active-glow', hexToRgba(hex, 0.36));

        const dot = document.createElement('span');
        dot.className = 'color-dot';
        dot.style.backgroundColor = hex;
        dot.style.color = hex;
        btn.appendChild(dot);
      } else if (group.qualified) {
        const hex = val === '学芸員資格' ? '#fbbf24' : '#2dd4bf';
        btn.style.setProperty('--tag-active-border', hex);
        btn.style.setProperty('--tag-active-bg', hexToRgba(hex, 0.22));
        btn.style.setProperty('--tag-active-glow', hexToRgba(hex, 0.34));
      }

      const labelSpan = document.createElement('span');
      labelSpan.textContent = group.format(val);
      btn.appendChild(labelSpan);

      const countSpan = document.createElement('span');
      countSpan.className = 'tag-count';
      countSpan.textContent = String(count);
      btn.appendChild(countSpan);

      btn.addEventListener('click', () => {
        toggleTag(group.key, val);
      });

      list.appendChild(btn);
    }

    section.appendChild(list);
    dom.tagGroups.appendChild(section);
  }

  // 分野凡例
  dom.fieldLegend.innerHTML = '';
  for (const field of FIELD_ORDER) {
    const item = document.createElement('span');
    item.className = 'legend-item';
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.backgroundColor = FIELD_COLORS[field];
    dot.style.color = FIELD_COLORS[field];
    const text = document.createElement('span');
    text.textContent = field;
    item.appendChild(dot);
    item.appendChild(text);
    dom.fieldLegend.appendChild(item);
  }
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Three.js シーン初期化
function initThree() {
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#03060d', 0.0024);

  const width = window.innerWidth;
  const height = window.innerHeight;

  camera = new THREE.PerspectiveCamera(48, width / height, 0.5, 900);
  camera.position.copy(DEFAULT_CAMERA_POS);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.setClearColor('#03060d', 0);
  dom.sceneContainer.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.65;
  controls.zoomSpeed = 0.9;
  controls.minDistance = 28;
  controls.maxDistance = 360;
  controls.autoRotate = state.autoRotate;
  controls.autoRotateSpeed = 0.35;

  controls.addEventListener('start', () => {
    // ユーザー操作中はカメラ自動フォーカスを解除
    state.cameraLerpTarget = null;
    state.dragging = true;
  });
  controls.addEventListener('end', () => {
    state.dragging = false;
  });

  // 背景の星塵パーティクル
  const starCount = 900;
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    const r = 155 + Math.random() * 210;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.cos(phi);
    starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const tint = 0.55 + Math.random() * 0.45;
    starColors[i * 3] = tint * 0.72;
    starColors[i * 3 + 1] = tint * 0.85;
    starColors[i * 3 + 2] = tint;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starMat = new THREE.PointsMaterial({
    size: 1.4,
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  starField = new THREE.Points(starGeo, starMat);
  scene.add(starField);

  // 中心・外側のガイドリング（フィルタ時の空間把握を助ける）
  coreGuideRing = createGuideRing(38, '#38bdf8', 0.14);
  outerGuideRing = createGuideRing(104, '#64748b', 0.1);
  coreGuideRing.visible = false;
  outerGuideRing.visible = false;
  scene.add(coreGuideRing);
  scene.add(outerGuideRing);

  nodeGroup = new THREE.Group();
  scene.add(nodeGroup);

  resizeLabelCanvas();
}

function createGuideRing(radius, hexColor, opacity) {
  const segments = 96;
  const pts = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color: hexColor,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  return new THREE.Line(geo, mat);
}

// 全ペアの共通タグ数と関連科目ペアを事前構築
function buildGraphData() {
  const n = state.courses.length;
  state.allPairs = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const shared = countSharedTags(state.courses[i], state.courses[j]);
      if (shared >= 2) {
        state.allPairs.push({ a: i, b: j, shared });
      }
    }
  }

  const seenRelated = new Set();
  state.relatedPairs = [];
  for (let i = 0; i < n; i += 1) {
    const rels = state.courses[i].relatedIds || [];
    for (const rid of rels) {
      const j = state.courseById.get(rid);
      if (j === undefined || j === i) continue;
      const min = Math.min(i, j);
      const max = Math.max(i, j);
      const key = `${min}-${max}`;
      if (seenRelated.has(key)) continue;
      seenRelated.add(key);
      state.relatedPairs.push({ a: min, b: max });
    }
  }
}

// 150科目の3Dノードとベース方向ベクトルを作成
function buildNodes() {
  const glowTexture = createGlowTexture();
  const sphereGeo = new THREE.SphereGeometry(1, 16, 16);
  const n = state.courses.length;

  // 分野ごとにセクター角を持たせ、さらに黄金角で均等分散
  const fieldCounts = new Map();
  const fieldRunning = new Map();
  for (const f of FIELD_ORDER) {
    fieldCounts.set(f, state.courses.filter((c) => c.field === f).length);
    fieldRunning.set(f, 0);
  }

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < n; i += 1) {
    const course = state.courses[i];
    const hex = FIELD_COLORS[course.field] || '#38bdf8';
    const color = new THREE.Color(hex);

    // 黄金角スパイラル + 分野セクターバイアス
    const fi = FIELD_ORDER.indexOf(course.field);
    const localIdx = fieldRunning.get(course.field);
    fieldRunning.set(course.field, localIdx + 1);
    const fCount = Math.max(1, fieldCounts.get(course.field));

    const t = (localIdx + 0.5) / fCount;
    const baseAngle = fi >= 0 ? (fi / FIELD_ORDER.length) * Math.PI * 2 : 0;
    const angleSpread = (Math.PI * 2) / FIELD_ORDER.length;
    const theta = baseAngle + ((t - 0.5) * angleSpread * 0.88) + Math.sin(localIdx * 2.399) * 0.18;
    const yNorm = Math.cos(((localIdx + 0.5) / fCount) * Math.PI) * 0.82 + Math.sin(i * goldenAngle) * 0.15;
    const yClamped = Math.max(-0.92, Math.min(0.92, yNorm));
    const rHoriz = Math.sqrt(Math.max(0.01, 1 - yClamped * yClamped));

    const baseDir = new THREE.Vector3(
      Math.cos(theta) * rHoriz,
      yClamped,
      Math.sin(theta) * rHoriz
    ).normalize();

    const impNorm = Math.max(0, Math.min(1, (course.importance ?? 50) / 100));
    const coreScale = 0.72 + impNorm * 0.95;

    const sphereMat = new THREE.MeshBasicMaterial({
      color: color.clone(),
      transparent: true,
      opacity: 0.95,
    });
    const sphere = new THREE.Mesh(sphereGeo, sphereMat);
    sphere.scale.setScalar(coreScale);
    sphere.userData.nodeIndex = i;

    const glowMat = new THREE.SpriteMaterial({
      map: glowTexture,
      color: color.clone(),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(coreScale * 5.2);

    const startPos = baseDir.clone().multiplyScalar(14 + (1 - impNorm) * 62);
    sphere.position.copy(startPos);
    glow.position.copy(startPos);

    nodeGroup.add(sphere);
    nodeGroup.add(glow);
    pickableMeshes.push(sphere);

    state.nodes.push({
      course,
      index: i,
      hex,
      color,
      baseDir,
      currentPos: startPos.clone(),
      targetPos: startPos.clone(),
      sphere,
      glow,
      coreScale,
      impNorm,
      isMatch: true,
      matchRatio: 1,
      targetOpacity: 1,
      currentOpacity: 1,
      screenX: 0,
      screenY: 0,
      screenVisible: false,
      depth: 0,
    });
  }
}

// 共通タグ数の線（LineSegments）を再構築
function rebuildSharedEdgeGeometry() {
  if (sharedLineMesh) {
    scene.remove(sharedLineMesh);
    sharedLineGeo.dispose();
  }

  state.sharedEdges = state.allPairs.filter((p) => p.shared >= state.edgeThreshold);
  const count = state.sharedEdges.length;
  sharedPositions = new Float32Array(count * 2 * 3);
  sharedColors = new Float32Array(count * 2 * 3);

  sharedLineGeo = new THREE.BufferGeometry();
  sharedLineGeo.setAttribute('position', new THREE.BufferAttribute(sharedPositions, 3));
  sharedLineGeo.setAttribute('color', new THREE.BufferAttribute(sharedColors, 3));

  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  sharedLineMesh = new THREE.LineSegments(sharedLineGeo, mat);
  sharedLineMesh.frustumCulled = false;
  scene.add(sharedLineMesh);

  dom.edgeCountNum.textContent = count.toLocaleString('ja-JP');
  dom.thresholdValue.textContent = `${state.edgeThreshold}以上`;
  updateEdgeBuffers();
}

// 関連科目IDの線（LineSegments）を構築
function rebuildRelatedEdgeGeometry() {
  if (relatedLineMesh) {
    scene.remove(relatedLineMesh);
    relatedLineGeo.dispose();
  }

  const count = state.relatedPairs.length;
  relatedPositions = new Float32Array(count * 2 * 3);
  relatedColors = new Float32Array(count * 2 * 3);

  relatedLineGeo = new THREE.BufferGeometry();
  relatedLineGeo.setAttribute('position', new THREE.BufferAttribute(relatedPositions, 3));
  relatedLineGeo.setAttribute('color', new THREE.BufferAttribute(relatedColors, 3));

  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  relatedLineMesh = new THREE.LineSegments(relatedLineGeo, mat);
  relatedLineMesh.frustumCulled = false;
  scene.add(relatedLineMesh);
  updateEdgeBuffers();
}

// フィルタ判定と目標座標の再計算
function applyFilterAndLayout(instant = false) {
  const activeGroups = TAG_GROUPS.filter((g) => state.selectedTags[g.key].size > 0);
  const query = state.searchQuery.trim().toLowerCase();
  const filtering = activeGroups.length > 0 || query.length > 0;

  let matchCount = 0;
  const matchedNodes = [];
  const partialNodes = [];
  const nonMatchNodes = [];

  for (const node of state.nodes) {
    const c = node.course;
    let isMatch = true;
    let ratio = 1;

    if (filtering) {
      const searchOk =
        query.length === 0 ||
        c.title.toLowerCase().includes(query) ||
        c.summary.toLowerCase().includes(query) ||
        c.id.toLowerCase().includes(query);

      if (activeGroups.length === 0) {
        isMatch = searchOk;
        ratio = searchOk ? 1 : 0;
      } else if (state.filterMode === 'and') {
        let groupHits = 0;
        for (const g of activeGroups) {
          let hitInGroup = false;
          for (const val of state.selectedTags[g.key]) {
            if (courseHasTag(c, g.key, val)) {
              hitInGroup = true;
              break;
            }
          }
          if (hitInGroup) {
            groupHits += 1;
          }
        }
        isMatch = groupHits === activeGroups.length && searchOk;
        ratio = groupHits / activeGroups.length;
        if (!searchOk) ratio *= 0.5;
      } else {
        let tagHits = 0;
        let totalSelected = 0;
        for (const g of activeGroups) {
          totalSelected += state.selectedTags[g.key].size;
          for (const val of state.selectedTags[g.key]) {
            if (courseHasTag(c, g.key, val)) {
              tagHits += 1;
            }
          }
        }
        const anyTagHit = tagHits > 0;
        isMatch = query.length > 0 ? (anyTagHit || searchOk) : anyTagHit;
        ratio = totalSelected > 0 ? Math.min(1, tagHits / Math.min(totalSelected, activeGroups.length)) : 0;
        if (query.length > 0 && searchOk) ratio = Math.max(ratio, 0.7);
      }
    }

    node.isMatch = isMatch;
    node.matchRatio = ratio;
    if (isMatch) {
      matchCount += 1;
      matchedNodes.push(node);
    } else if (ratio > 0) {
      partialNodes.push(node);
    } else {
      nonMatchNodes.push(node);
    }
  }

  dom.matchCountNum.textContent = String(matchCount);
  const is2D = state.viewMode === '2d';
  coreGuideRing.visible = !is2D && filtering;
  outerGuideRing.visible = !is2D && filtering;

  if (is2D) {
    apply2DMatrixLayout(filtering);
  } else if (!filtering) {
    state.grid2D = null;
    // 初期状態：重要度が高いものほど中心寄りの立体球状プレクサス
    for (const node of state.nodes) {
      const r = 10 + (1 - node.impNorm) * 66;
      node.targetPos.copy(node.baseDir).multiplyScalar(r);
      node.targetOpacity = 0.72 + node.impNorm * 0.28;
    }
  } else {
    state.grid2D = null;
    // 該当科目：重要度の高い順に中心へ集結
    matchedNodes.sort((a, b) => b.impNorm - a.impNorm);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const mLen = matchedNodes.length;
    matchedNodes.forEach((node, idx) => {
      const normIdx = mLen <= 1 ? 0 : idx / (mLen - 1);
      const r = mLen === 1 ? 0 : 7 + normIdx * (14 + Math.min(20, mLen * 0.26));
      const y = mLen <= 1 ? 0 : 1 - ((idx + 0.5) / mLen) * 2;
      const rad = Math.sqrt(Math.max(0.01, 1 - y * y));
      const theta = idx * goldenAngle;
      node.targetPos.set(Math.cos(theta) * rad * r, y * r * 0.85, Math.sin(theta) * rad * r);
      node.targetOpacity = 1.0;
    });

    // 一部一致：中間シェルへ配置
    for (const node of partialNodes) {
      const r = 74 + (1 - node.matchRatio) * 24 + (1 - node.impNorm) * 10;
      node.targetPos.copy(node.baseDir).multiplyScalar(r);
      node.targetOpacity = 0.34;
    }

    // 不一致：外周シェルへ押し出し
    for (const node of nonMatchNodes) {
      const r = 106 + (1 - node.impNorm) * 18;
      node.targetPos.copy(node.baseDir).multiplyScalar(r);
      node.targetOpacity = 0.2;
    }
  }

  if (instant) {
    for (const node of state.nodes) {
      node.currentPos.copy(node.targetPos);
      node.currentOpacity = node.targetOpacity;
      node.sphere.position.copy(node.currentPos);
      node.glow.position.copy(node.currentPos);
    }
  }

  updateEdgeBuffers();
}

// 頂点位置と頂点カラーを毎フレーム更新（ホバー/選択/フィルタ状態を反映）
function updateEdgeBuffers() {
  const focusIdx = state.selectedIndex >= 0 ? state.selectedIndex : state.hoveredIndex;
  const filtering = hasActiveFilter();

  // 共通タグ数の接続線
  if (sharedLineGeo && sharedPositions && sharedColors) {
    const baseIntensity = state.edgeThreshold <= 2 ? 0.08 : state.edgeThreshold === 3 ? 0.14 : 0.28;
    for (let i = 0; i < state.sharedEdges.length; i += 1) {
      const edge = state.sharedEdges[i];
      const na = state.nodes[edge.a];
      const nb = state.nodes[edge.b];
      const vIdx = i * 6;

      sharedPositions[vIdx] = na.currentPos.x;
      sharedPositions[vIdx + 1] = na.currentPos.y;
      sharedPositions[vIdx + 2] = na.currentPos.z;
      sharedPositions[vIdx + 3] = nb.currentPos.x;
      sharedPositions[vIdx + 4] = nb.currentPos.y;
      sharedPositions[vIdx + 5] = nb.currentPos.z;

      let intensity = baseIntensity + (edge.shared - state.edgeThreshold) * 0.16;
      if (focusIdx >= 0) {
        if (edge.a === focusIdx || edge.b === focusIdx) {
          intensity = 0.85;
        } else {
          intensity *= 0.14;
        }
      } else if (filtering) {
        if (na.isMatch && nb.isMatch) {
          intensity = Math.min(0.88, intensity * 2.15 + 0.18);
        } else if (na.isMatch || nb.isMatch) {
          intensity *= 0.12;
        } else {
          intensity *= 0.06;
        }
      }

      tmpColor.copy(na.color).multiplyScalar(intensity);
      tmpColorB.copy(nb.color).multiplyScalar(intensity);

      if (focusIdx >= 0 && (edge.a === focusIdx || edge.b === focusIdx)) {
        tmpColor.lerp(highlightColor, 0.25);
        tmpColorB.lerp(highlightColor, 0.25);
      }

      sharedColors[vIdx] = tmpColor.r;
      sharedColors[vIdx + 1] = tmpColor.g;
      sharedColors[vIdx + 2] = tmpColor.b;
      sharedColors[vIdx + 3] = tmpColorB.r;
      sharedColors[vIdx + 4] = tmpColorB.g;
      sharedColors[vIdx + 5] = tmpColorB.b;
    }
    sharedLineGeo.attributes.position.needsUpdate = true;
    sharedLineGeo.attributes.color.needsUpdate = true;
  }

  // 関連科目ライン（relatedIds）
  if (relatedLineGeo && relatedPositions && relatedColors) {
    for (let i = 0; i < state.relatedPairs.length; i += 1) {
      const edge = state.relatedPairs[i];
      const na = state.nodes[edge.a];
      const nb = state.nodes[edge.b];
      const vIdx = i * 6;

      relatedPositions[vIdx] = na.currentPos.x;
      relatedPositions[vIdx + 1] = na.currentPos.y;
      relatedPositions[vIdx + 2] = na.currentPos.z;
      relatedPositions[vIdx + 3] = nb.currentPos.x;
      relatedPositions[vIdx + 4] = nb.currentPos.y;
      relatedPositions[vIdx + 5] = nb.currentPos.z;

      const isFocusedEdge = focusIdx >= 0 && (edge.a === focusIdx || edge.b === focusIdx);
      let intensity = 0;
      if (isFocusedEdge) {
        intensity = 1.0;
      } else if (state.showRelatedEdges) {
        if (focusIdx >= 0) {
          intensity = 0.04;
        } else if (filtering) {
          intensity = na.isMatch && nb.isMatch ? 0.52 : 0.04;
        } else {
          intensity = 0.19;
        }
      }

      tmpColor.copy(relatedColor).multiplyScalar(intensity);
      relatedColors[vIdx] = tmpColor.r;
      relatedColors[vIdx + 1] = tmpColor.g;
      relatedColors[vIdx + 2] = tmpColor.b;
      relatedColors[vIdx + 3] = tmpColor.r;
      relatedColors[vIdx + 4] = tmpColor.g;
      relatedColors[vIdx + 5] = tmpColor.b;
    }
    relatedLineGeo.attributes.position.needsUpdate = true;
    relatedLineGeo.attributes.color.needsUpdate = true;
  }
}

// タグ選択トグル
function toggleTag(groupKey, value) {
  const set = state.selectedTags[groupKey];
  if (set.has(value)) {
    set.delete(value);
  } else {
    set.add(value);
  }
  syncTagButtons();
  applyFilterAndLayout(false);
}

function setSingleTag(groupKey, value) {
  for (const g of TAG_GROUPS) {
    state.selectedTags[g.key].clear();
  }
  state.selectedTags[groupKey].add(value);
  syncTagButtons();
  applyFilterAndLayout(false);
  showToast(`「${groupKey === 'year' ? `${value}年` : value}」で絞り込みました`);
}

function syncTagButtons() {
  const buttons = dom.tagGroups.querySelectorAll('.tag-btn');
  for (const btn of buttons) {
    const g = btn.dataset.group;
    const raw = btn.dataset.value;
    const val = g === 'year' ? Number(raw) : raw;
    const active = state.selectedTags[g].has(val);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function clearAllFilters() {
  for (const g of TAG_GROUPS) {
    state.selectedTags[g.key].clear();
  }
  state.searchQuery = '';
  dom.searchInput.value = '';
  syncTagButtons();
  applyFilterAndLayout(false);
}

function resetCameraView() {
  if (state.viewMode === '2d') {
    state.cameraLerpTarget = get2DCameraPose();
  } else {
    state.cameraLerpTarget = {
      pos: DEFAULT_CAMERA_POS.clone(),
      target: DEFAULT_TARGET.clone(),
    };
  }
}

// 2Dマップ表示用のカメラ位置を計算（左パネルが開いている時は右側領域の中央へ収める）
function get2DCameraPose() {
  const g = state.grid2D || { totalW: 270, totalH: 184 };
  const vFovRad = (camera.fov * Math.PI) / 180;
  const winW = Math.max(1, window.innerWidth);
  const winH = Math.max(1, window.innerHeight);
  const aspect = Math.max(0.6, winW / winH);
  const halfTanV = Math.tan(vFovRad / 2);
  const halfTanH = halfTanV * aspect;

  const panelOpen = !dom.controlPanel.classList.contains('collapsed') && winW > 820;
  const leftReservePx = panelOpen ? 316 : 0;
  const availFracW = Math.max(0.5, (winW - leftReservePx) / winW);

  const padH = g.totalH * 0.5 + 38;
  const padW = g.totalW * 0.5 + 38;
  const distV = padH / halfTanV;
  const distH = padW / (halfTanH * availFracW);
  const z = Math.min(420, Math.max(205, Math.max(distV, distH)));

  const worldW = 2 * z * halfTanH;
  const offsetX = panelOpen ? -((leftReservePx * 0.5) / winW) * worldW : 0;
  const offsetY = 8;

  return {
    pos: new THREE.Vector3(offsetX, offsetY, z),
    target: new THREE.Vector3(offsetX, offsetY, 0),
  };
}

// 2Dマトリクス配置（横: 種別[分野/区分]、縦: 学年[1年〜4年]）
function apply2DMatrixLayout(filtering) {
  const isFieldAxis = state.axis2D === 'field';
  const colValues = isFieldAxis ? FIELD_ORDER : REQUIREMENT_ORDER;
  const colLabels = colValues.map((v) => ({
    value: v,
    label: v,
    color: isFieldAxis ? FIELD_COLORS[v] : null,
  }));
  const rowValues = [1, 2, 3, 4];
  const rowLabels = rowValues.map((y) => ({ value: y, label: `${y}年` }));

  const colCount = colValues.length;
  const rowCount = rowValues.length;
  const colWidth = isFieldAxis ? 54 : 68;
  const rowHeight = 46;
  const totalW = colWidth * colCount;
  const totalH = rowHeight * rowCount;
  const startX = -totalW / 2;
  const startY = totalH / 2;

  state.grid2D = {
    colLabels,
    rowLabels,
    colWidth,
    rowHeight,
    startX,
    startY,
    totalW,
    totalH,
  };

  // セルごとにノードを格納
  const buckets = new Map();
  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      buckets.set(`${r}-${c}`, []);
    }
  }

  for (const node of state.nodes) {
    const rowIdx = Math.max(0, rowValues.indexOf(node.course.year));
    const colKeyVal = isFieldAxis ? node.course.field : node.course.requirement;
    let colIdx = colValues.indexOf(colKeyVal);
    if (colIdx < 0) colIdx = colCount - 1;
    buckets.get(`${rowIdx}-${colIdx}`).push(node);
  }

  // セル内で重要度（およびフィルタ該当）順に整列配置
  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      const list = buckets.get(`${r}-${c}`);
      list.sort((a, b) => {
        if (filtering && a.isMatch !== b.isMatch) return a.isMatch ? -1 : 1;
        return b.impNorm - a.impNorm;
      });

      const cellCenterX = startX + (c + 0.5) * colWidth;
      const cellTopY = startY - r * rowHeight;
      const count = list.length;
      if (count === 0) continue;

      const colsInCell = count <= 3 ? count : count <= 8 ? 2 : 3;
      const rowsInCell = Math.ceil(count / colsInCell);
      const padX = colWidth * 0.14;
      const padTop = 7.5;
      const padBottom = 6.5;
      const usableW = colWidth - padX * 2;
      const usableH = rowHeight - padTop - padBottom;

      const stepX = colsInCell === 1 ? 0 : usableW / (colsInCell - 1);
      const stepY = rowsInCell === 1 ? 0 : usableH / (rowsInCell - 1);

      list.forEach((node, idx) => {
        const cr = Math.floor(idx / colsInCell);
        const cc = idx % colsInCell;
        const itemsInThisRow = cr === rowsInCell - 1 ? count - cr * colsInCell : colsInCell;
        const rowSpanW = itemsInThisRow === 1 ? 0 : (itemsInThisRow - 1) * stepX;
        const x = cellCenterX - rowSpanW / 2 + cc * stepX;
        const y = rowsInCell === 1
          ? cellTopY - rowHeight * 0.48
          : cellTopY - padTop - cr * stepY;
        const z = filtering ? (node.isMatch ? 3 : -3) : 0;

        node.targetPos.set(x, y, z);
        if (!filtering) {
          node.targetOpacity = 0.8 + node.impNorm * 0.2;
        } else if (node.isMatch) {
          node.targetOpacity = 1.0;
        } else if (node.matchRatio > 0) {
          node.targetOpacity = 0.34;
        } else {
          node.targetOpacity = 0.18;
        }
      });
    }
  }
}

// 3D / 2D 表示モード切替
function setViewMode(mode) {
  if (state.viewMode === mode) return;
  state.viewMode = mode;

  const is2D = mode === '2d';
  dom.view3DBtn.classList.toggle('active', !is2D);
  dom.view3DBtn.setAttribute('aria-pressed', !is2D ? 'true' : 'false');
  dom.view2DBtn.classList.toggle('active', is2D);
  dom.view2DBtn.setAttribute('aria-pressed', is2D ? 'true' : 'false');
  dom.axis2DWrap.hidden = !is2D;

  if (is2D) {
    controls.enableRotate = false;
    controls.autoRotate = false;
    controls.screenSpacePanning = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    dom.hintText.textContent = 'ドラッグ: 移動 ・ スクロール: 拡大縮小 ・ クリック: 詳細表示';
    dom.toggleAutorotate.disabled = true;
    starField.visible = false;
    applyFilterAndLayout(false);
    state.cameraLerpTarget = get2DCameraPose();
  } else {
    controls.enableRotate = true;
    controls.autoRotate = state.autoRotate;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    dom.hintText.textContent = '左ドラッグ: 回転 ・ スクロール: 拡大縮小 ・ クリック: 詳細表示 ・ 右ドラッグ: 移動';
    dom.toggleAutorotate.disabled = false;
    starField.visible = true;
    applyFilterAndLayout(false);
    state.cameraLerpTarget = {
      pos: DEFAULT_CAMERA_POS.clone(),
      target: DEFAULT_TARGET.clone(),
    };
  }
}

function setAxis2D(axis) {
  if (state.axis2D === axis) return;
  state.axis2D = axis;
  const isField = axis === 'field';
  dom.axisFieldBtn.classList.toggle('active', isField);
  dom.axisFieldBtn.setAttribute('aria-pressed', isField ? 'true' : 'false');
  dom.axisRequirementBtn.classList.toggle('active', !isField);
  dom.axisRequirementBtn.setAttribute('aria-pressed', !isField ? 'true' : 'false');

  if (state.viewMode === '2d') {
    applyFilterAndLayout(false);
    state.cameraLerpTarget = get2DCameraPose();
  }
}

// 科目詳細パネルを表示
function selectNode(index, focusCamera = true) {
  state.selectedIndex = index;
  if (index < 0) {
    dom.detailPanel.hidden = true;
    return;
  }

  const node = state.nodes[index];
  const c = node.course;
  const accentHex = node.hex;

  dom.detailAccent.style.background = accentHex;
  dom.detailAccent.style.boxShadow = `0 0 18px ${accentHex}`;
  dom.detailId.textContent = c.id;
  dom.detailTitle.textContent = c.title;

  dom.detailTags.innerHTML = '';
  const tagItems = [
    { group: 'requirement', value: c.requirement, text: c.requirement },
    { group: 'year', value: c.year, text: `${c.year}年` },
    { group: 'field', value: c.field, text: c.field, color: accentHex },
    { group: 'type', value: c.type, text: c.type },
    { group: 'term', value: c.term, text: c.term },
  ];
  if (Array.isArray(c.qualifications)) {
    for (const q of c.qualifications) {
      tagItems.push({
        group: 'qualifications',
        value: q,
        text: q,
        color: q === '学芸員資格' ? '#fbbf24' : '#2dd4bf',
      });
    }
  }
  for (const t of tagItems) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'detail-tag-btn';
    btn.title = `「${t.text}」で絞り込む`;
    if (t.color) {
      const dot = document.createElement('span');
      dot.className = 'color-dot';
      dot.style.backgroundColor = t.color;
      dot.style.color = t.color;
      btn.appendChild(dot);
    }
    const span = document.createElement('span');
    span.textContent = t.text;
    btn.appendChild(span);
    btn.addEventListener('click', () => setSingleTag(t.group, t.value));
    dom.detailTags.appendChild(btn);
  }

  dom.detailCredits.textContent = `${c.credits}単位`;
  dom.detailImportance.textContent = `${c.importance} / 100`;
  dom.detailImportanceBar.style.width = `${Math.max(0, Math.min(100, c.importance))}%`;
  dom.detailImportanceBar.style.background = `linear-gradient(90deg, ${accentHex}, #e0f2fe)`;
  dom.detailImportanceBarWrap.setAttribute('aria-valuenow', String(c.importance));
  dom.detailSummary.textContent = c.summary;

  dom.detailRelated.innerHTML = '';
  const relIds = c.relatedIds || [];
  if (relIds.length === 0) {
    const li = document.createElement('li');
    li.style.color = '#94a3b8';
    li.textContent = '登録された関連科目はありません';
    dom.detailRelated.appendChild(li);
  } else {
    for (const rid of relIds) {
      const rIdx = state.courseById.get(rid);
      if (rIdx === undefined) continue;
      const rNode = state.nodes[rIdx];
      const rc = rNode.course;
      const shared = countSharedTags(c, rc);

      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'related-item-btn';

      const left = document.createElement('span');
      left.className = 'related-left';
      const dot = document.createElement('span');
      dot.className = 'color-dot';
      dot.style.backgroundColor = rNode.hex;
      dot.style.color = rNode.hex;
      const title = document.createElement('span');
      title.className = 'related-title';
      title.textContent = rc.title;
      left.appendChild(dot);
      left.appendChild(title);

      const meta = document.createElement('span');
      meta.className = 'related-meta';
      meta.textContent = `共通${shared}`;

      btn.appendChild(left);
      btn.appendChild(meta);
      btn.addEventListener('click', () => selectNode(rIdx, true));
      li.appendChild(btn);
      dom.detailRelated.appendChild(li);
    }
  }

  dom.detailPanel.hidden = false;

  if (focusCamera && state.viewMode === '3d') {
    const targetPos = node.targetPos.clone();
    const dir = camera.position.clone().sub(controls.target).normalize();
    const desiredDist = Math.min(Math.max(camera.position.distanceTo(controls.target), 68), 125);
    state.cameraLerpTarget = {
      target: targetPos,
      pos: targetPos.clone().add(dir.multiplyScalar(desiredDist)),
    };
  }
}

function showToast(msg) {
  dom.statusToast.textContent = msg;
  dom.statusToast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    dom.statusToast.hidden = true;
  }, 2200);
}

// 2D Canvas オーバーレイによる常時ラベル描画
function resizeLabelCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  dom.labelCanvas.width = Math.floor(w * dpr);
  dom.labelCanvas.height = Math.floor(h * dpr);
  dom.labelCanvas.style.width = `${w}px`;
  dom.labelCanvas.style.height = `${h}px`;
  labelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function draw2DGrid() {
  const g = state.grid2D;
  if (!g) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const halfW = w * 0.5;
  const halfH = h * 0.5;

  const projectPt = (wx, wy) => {
    tmpVec.set(wx, wy, 0).project(camera);
    return {
      x: tmpVec.x * halfW + halfW,
      y: -tmpVec.y * halfH + halfH,
    };
  };

  const colCount = g.colLabels.length;
  const rowCount = g.rowLabels.length;
  const tl = projectPt(g.startX, g.startY);
  const br = projectPt(g.startX + g.totalW, g.startY - g.totalH);
  const gridW = br.x - tl.x;
  const gridH = br.y - tl.y;

  labelCtx.save();

  // セルの薄い交互背景
  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      const p1 = projectPt(g.startX + c * g.colWidth, g.startY - r * g.rowHeight);
      const p2 = projectPt(g.startX + (c + 1) * g.colWidth, g.startY - (r + 1) * g.rowHeight);
      const alt = (r + c) % 2 === 0;
      labelCtx.fillStyle = alt ? 'rgba(15, 23, 42, 0.28)' : 'rgba(30, 41, 59, 0.14)';
      labelCtx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
    }
  }

  // 外枠とグリッド線
  labelCtx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  labelCtx.lineWidth = 1;
  labelCtx.strokeRect(tl.x, tl.y, gridW, gridH);

  labelCtx.beginPath();
  for (let c = 1; c < colCount; c += 1) {
    const pTop = projectPt(g.startX + c * g.colWidth, g.startY);
    const pBot = projectPt(g.startX + c * g.colWidth, g.startY - g.totalH);
    labelCtx.moveTo(pTop.x, pTop.y);
    labelCtx.lineTo(pBot.x, pBot.y);
  }
  for (let r = 1; r < rowCount; r += 1) {
    const pLeft = projectPt(g.startX, g.startY - r * g.rowHeight);
    const pRight = projectPt(g.startX + g.totalW, g.startY - r * g.rowHeight);
    labelCtx.moveTo(pLeft.x, pLeft.y);
    labelCtx.lineTo(pRight.x, pRight.y);
  }
  labelCtx.stroke();

  // 横軸見出し（上）
  labelCtx.textAlign = 'center';
  labelCtx.textBaseline = 'bottom';
  for (let c = 0; c < colCount; c += 1) {
    const info = g.colLabels[c];
    const center = projectPt(g.startX + (c + 0.5) * g.colWidth, g.startY);
    labelCtx.font = '600 12px "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", system-ui, sans-serif';
    labelCtx.fillStyle = info.color || '#e2e8f0';
    labelCtx.fillText(info.label, center.x, center.y - 10);

    // アンダーライン
    const lineHalf = Math.min(28, (gridW / colCount) * 0.35);
    labelCtx.strokeStyle = info.color || 'rgba(148, 163, 184, 0.55)';
    labelCtx.lineWidth = 2;
    labelCtx.beginPath();
    labelCtx.moveTo(center.x - lineHalf, center.y - 5);
    labelCtx.lineTo(center.x + lineHalf, center.y - 5);
    labelCtx.stroke();
  }

  // 縦軸見出し（左：1年〜4年）
  labelCtx.textAlign = 'right';
  labelCtx.textBaseline = 'middle';
  labelCtx.font = '600 12px "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", system-ui, sans-serif';
  for (let r = 0; r < rowCount; r += 1) {
    const rowInfo = g.rowLabels[r];
    const center = projectPt(g.startX, g.startY - (r + 0.5) * g.rowHeight);
    labelCtx.fillStyle = '#cbd5e1';
    labelCtx.fillText(rowInfo.label, center.x - 12, center.y);
  }

  labelCtx.restore();
}

function drawLabels() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  labelCtx.clearRect(0, 0, w, h);

  if (state.viewMode === '2d') {
    draw2DGrid();
  }

  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const filtering = hasActiveFilter();
  const focusIdx = state.selectedIndex >= 0 ? state.selectedIndex : state.hoveredIndex;

  // 関連強調用セット
  let relatedSet = null;
  if (focusIdx >= 0) {
    relatedSet = new Set();
    const focusCourse = state.nodes[focusIdx].course;
    for (const rid of focusCourse.relatedIds || []) {
      const idx = state.courseById.get(rid);
      if (idx !== undefined) relatedSet.add(idx);
    }
  }

  // 全ノードをスクリーン座標へ投影
  const projected = [];
  for (const node of state.nodes) {
    tmpVec.copy(node.currentPos).project(camera);
    const inFront = tmpVec.z >= -1 && tmpVec.z <= 1;
    const sx = tmpVec.x * halfW + halfW;
    const sy = -tmpVec.y * halfH + halfH;
    const dist = camera.position.distanceTo(node.currentPos);

    node.screenX = sx;
    node.screenY = sy;
    node.depth = dist;
    node.screenVisible = inFront && sx > -120 && sx < w + 120 && sy > -40 && sy < h + 40;

    if (node.screenVisible) {
      projected.push(node);
    }
  }

  // 奥から手前の順に描画（ただし重要/該当/選択ラベルは最前面）
  projected.sort((a, b) => {
    const aFocus = a.index === focusIdx ? 3 : relatedSet?.has(a.index) ? 2 : a.isMatch ? 1 : 0;
    const bFocus = b.index === focusIdx ? 3 : relatedSet?.has(b.index) ? 2 : b.isMatch ? 1 : 0;
    if (aFocus !== bFocus) return aFocus - bFocus;
    return b.depth - a.depth;
  });

  labelCtx.textAlign = 'center';
  labelCtx.textBaseline = 'top';

  const placedPriorityRects = [];

  for (const node of projected) {
    const isFocused = node.index === focusIdx;
    const isRelated = relatedSet ? relatedSet.has(node.index) : false;

    const is2D = state.viewMode === '2d';
    const distFactor = is2D
      ? Math.max(0.76, Math.min(1.18, 210 / Math.max(90, node.depth)))
      : Math.max(0.55, Math.min(1.22, 138 / Math.max(40, node.depth)));
    let fontSize = (is2D ? 8.2 + node.impNorm * 1.4 : 9.0 + node.impNorm * 2.8) * distFactor;
    let alpha = is2D ? 0.88 : 0.25 + (distFactor - 0.55) * 0.72;

    if (isFocused) {
      fontSize = Math.max(13, fontSize * 1.18);
      alpha = 1.0;
    } else if (isRelated) {
      fontSize = Math.max(11, fontSize * 1.04);
      alpha = 0.96;
    } else if (focusIdx >= 0) {
      alpha *= 0.28;
    } else if (filtering) {
      if (node.isMatch) {
        fontSize = Math.max(10.5, fontSize * 1.08);
        alpha = Math.min(1, alpha * 1.2 + 0.18);
      } else if (node.matchRatio > 0) {
        alpha = Math.min(0.42, alpha * 0.55);
      } else {
        alpha = Math.min(0.24, alpha * 0.34);
      }
    } else {
      alpha = Math.max(0.28, Math.min(0.92, alpha * (0.72 + node.impNorm * 0.35)));
    }

    const offsetY = Math.max(6, node.coreScale * 4.4 * distFactor);
    const labelX = node.screenX;
    let labelY = node.screenY + offsetY;
    const text = node.course.title;

    labelCtx.save();
    labelCtx.globalAlpha = alpha;
    labelCtx.font = `${isFocused || (filtering && node.isMatch) ? 600 : 400} ${fontSize.toFixed(1)}px "Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", system-ui, sans-serif`;

    // 選択中・関連科目のラベルが重なった場合は上下に軽くずらして可読性を確保
    if (isRelated || isFocused) {
      const m = labelCtx.measureText(text);
      const bw = m.width + 12;
      const bh = fontSize + 6;
      const step = bh + 2;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const rect = {
          left: labelX - bw / 2,
          right: labelX + bw / 2,
          top: labelY,
          bottom: labelY + bh,
        };
        const overlaps = placedPriorityRects.some(
          (r) => !(rect.right < r.left || rect.left > r.right || rect.bottom < r.top || rect.top > r.bottom)
        );
        if (!overlaps) {
          placedPriorityRects.push(rect);
          break;
        }
        labelY += step;
      }
    }

    if (isFocused) {
      // 選択・ホバー中は読みやすい発光ピル背景付き
      const metrics = labelCtx.measureText(text);
      const padX = 8;
      const boxW = metrics.width + padX * 2;
      const boxH = fontSize + 8;
      const rx = labelX - boxW / 2;
      const ry = labelY - 3;

      labelCtx.fillStyle = 'rgba(5, 10, 22, 0.92)';
      labelCtx.strokeStyle = node.hex;
      labelCtx.lineWidth = 1.4;
      roundRect(labelCtx, rx, ry, boxW, boxH, 6);
      labelCtx.fill();
      labelCtx.stroke();

      labelCtx.fillStyle = '#ffffff';
      labelCtx.fillText(text, labelX, labelY + 1);
    } else {
      // 背景の線と被っても視認性を確保する極細ダークアウトライン
      labelCtx.lineWidth = 2.6;
      labelCtx.strokeStyle = 'rgba(3, 6, 13, 0.85)';
      labelCtx.lineJoin = 'round';
      labelCtx.strokeText(text, labelX, labelY);

      if (isRelated) {
        labelCtx.fillStyle = '#fef08a';
      } else if (filtering && node.isMatch) {
        labelCtx.fillStyle = '#f8fafc';
      } else {
        labelCtx.fillStyle = node.hex;
      }
      labelCtx.fillText(text, labelX, labelY);
    }

    labelCtx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// イベント登録
function bindEvents() {
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    resizeLabelCanvas();
  });

  // パネル折りたたみ
  dom.togglePanelBtn.addEventListener('click', () => {
    const collapsed = dom.controlPanel.classList.toggle('collapsed');
    dom.togglePanelBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    dom.togglePanelBtn.setAttribute('aria-label', collapsed ? 'フィルタパネルを展開' : 'フィルタパネルを折りたたむ');
    dom.togglePanelBtn.querySelector('span').textContent = collapsed ? '+' : '−';
    if (state.viewMode === '2d') {
      state.cameraLerpTarget = get2DCameraPose();
    }
  });

  // 3D / 2D 切替
  dom.view3DBtn.addEventListener('click', () => setViewMode('3d'));
  dom.view2DBtn.addEventListener('click', () => setViewMode('2d'));
  dom.axisFieldBtn.addEventListener('click', () => setAxis2D('field'));
  dom.axisRequirementBtn.addEventListener('click', () => setAxis2D('requirement'));

  // 検索
  dom.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    applyFilterAndLayout(false);
  });

  // AND / OR 切替
  dom.modeAndBtn.addEventListener('click', () => {
    state.filterMode = 'and';
    dom.modeAndBtn.classList.add('active');
    dom.modeAndBtn.setAttribute('aria-pressed', 'true');
    dom.modeOrBtn.classList.remove('active');
    dom.modeOrBtn.setAttribute('aria-pressed', 'false');
    applyFilterAndLayout(false);
  });

  dom.modeOrBtn.addEventListener('click', () => {
    state.filterMode = 'or';
    dom.modeOrBtn.classList.add('active');
    dom.modeOrBtn.setAttribute('aria-pressed', 'true');
    dom.modeAndBtn.classList.remove('active');
    dom.modeAndBtn.setAttribute('aria-pressed', 'false');
    applyFilterAndLayout(false);
  });

  // クリア・リセット
  dom.clearTagsBtn.addEventListener('click', clearAllFilters);
  dom.resetViewBtn.addEventListener('click', resetCameraView);

  // 共通タグ最小数スライダー
  dom.thresholdSlider.addEventListener('input', (e) => {
    state.edgeThreshold = Number(e.target.value);
    rebuildSharedEdgeGeometry();
  });

  // 関連科目ライン切替
  dom.toggleRelatedEdges.addEventListener('change', (e) => {
    state.showRelatedEdges = e.target.checked;
    updateEdgeBuffers();
  });

  // 自動回転切替
  dom.toggleAutorotate.addEventListener('change', (e) => {
    state.autoRotate = e.target.checked;
    controls.autoRotate = state.autoRotate;
  });

  // 詳細パネルを閉じる
  dom.closeDetailBtn.addEventListener('click', () => selectNode(-1, false));

  // Escapeキー
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.selectedIndex >= 0) {
      selectNode(-1, false);
    }
  });

  // マウスホバー＆クリック（Three.js Raycaster）
  const canvasEl = renderer.domElement;
  canvasEl.addEventListener('pointermove', (e) => {
    const rect = canvasEl.getBoundingClientRect();
    pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    updateHover();
  });

  canvasEl.addEventListener('pointerdown', (e) => {
    state.pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  canvasEl.addEventListener('pointerup', (e) => {
    if (!state.pointerDownPos) return;
    const dx = e.clientX - state.pointerDownPos.x;
    const dy = e.clientY - state.pointerDownPos.y;
    state.pointerDownPos = null;
    if (Math.hypot(dx, dy) > 5) return;

    const hitIdx = pickNode();
    if (hitIdx >= 0) {
      selectNode(hitIdx, true);
    } else if (state.selectedIndex >= 0 && e.button === 0) {
      selectNode(-1, false);
    }
  });

  canvasEl.addEventListener('pointerleave', () => {
    state.hoveredIndex = -1;
    dom.sceneContainer.classList.remove('is-hovering');
  });
}

function pickNode() {
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(pickableMeshes, false);
  if (hits.length > 0) {
    return hits[0].object.userData.nodeIndex;
  }
  return -1;
}

function updateHover() {
  if (state.dragging) return;
  const hitIdx = pickNode();
  state.hoveredIndex = hitIdx;
  dom.sceneContainer.classList.toggle('is-hovering', hitIdx >= 0);
}

// アニメーションループ
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  const lerpFactor = reducedMotion ? 1.0 : 1 - Math.exp(-5.4 * dt);
  const focusIdx = state.selectedIndex >= 0 ? state.selectedIndex : state.hoveredIndex;
  const pulse = 1 + Math.sin(now * 0.0032) * 0.06;

  // カメラフォーカス補間
  if (state.cameraLerpTarget) {
    camera.position.lerp(state.cameraLerpTarget.pos, 1 - Math.exp(-4.2 * dt));
    controls.target.lerp(state.cameraLerpTarget.target, 1 - Math.exp(-4.2 * dt));
    if (
      camera.position.distanceTo(state.cameraLerpTarget.pos) < 0.25 &&
      controls.target.distanceTo(state.cameraLerpTarget.target) < 0.25
    ) {
      state.cameraLerpTarget = null;
    }
  }

  // ノード位置・発光・透明度を更新
  for (const node of state.nodes) {
    node.currentPos.lerp(node.targetPos, lerpFactor);
    node.currentOpacity += (node.targetOpacity - node.currentOpacity) * lerpFactor;

    node.sphere.position.copy(node.currentPos);
    node.glow.position.copy(node.currentPos);

    const isFocused = node.index === focusIdx;
    const scaleBoost = isFocused ? 1.48 * pulse : (node.isMatch && hasActiveFilter() ? 1.18 : 1.0);
    node.sphere.scale.setScalar(node.coreScale * scaleBoost);
    node.glow.scale.setScalar(node.coreScale * (isFocused ? 8.2 * pulse : 5.2 * scaleBoost));

    const matOpacity = isFocused ? 1.0 : focusIdx >= 0 ? Math.max(0.18, node.currentOpacity * 0.45) : node.currentOpacity;
    node.sphere.material.opacity = matOpacity;
    node.glow.material.opacity = isFocused ? 0.98 : matOpacity * 0.72;
  }

  // 背景とガイドリングの微細な回転
  if (!reducedMotion && state.viewMode === '3d') {
    starField.rotation.y += dt * 0.008;
    coreGuideRing.rotation.z += dt * 0.03;
    coreGuideRing.rotation.x = Math.PI * 0.14;
    outerGuideRing.rotation.x = Math.PI * 0.14;
  }

  controls.update();
  updateEdgeBuffers();
  renderer.render(scene, camera);
  drawLabels();
}

init();
