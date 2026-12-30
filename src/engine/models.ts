// Modèles 3D : lecture des formats courants et mise à la norme du moteur (lumière linéaire ACEScg, alpha prémultiplié, matières physiques).
import * as THREE from 'three'
import type { M4 } from './space'
import { toAp1, type Model } from './scene3d'

export const MODEL_EXT = /\.(glb|gltf|fbx|obj|stl|ply|usdz|usda|usdc|usd)$/i
/** Lit un modèle. `address` : adresse où charger un fichier voisin (texture, tampon), donnée par son chemin relatif. */
export async function readModel(id: string, name: string, data: ArrayBuffer, address: (rel: string) => string): Promise<Model & { notes: string[] }> {
  const ext = name.toLowerCase().match(/\.(\w+)$/)?.[1] ?? '', M = new THREE.LoadingManager(), notes: string[] = [], lost = new Set<string>(), BASE = 'm3d:/'
  M.setURLModifier(u => { if (/^(data|blob):/.test(u)) return u; if (/^https?:/i.test(u)) { lost.add(u.split('/').pop()!); return 'data:,' } let r = u.startsWith(BASE) ? u.slice(BASE.length) : u; try { r = decodeURIComponent(r) } catch { /* nom déjà en clair */ } return address(r.replace(/\\/g, '/').replace(/^.*[/](?=[^/]+$)/, m => /^([a-z]:|\/)/i.test(m) ? '' : m)) }); M.onError = u => { lost.add(decodeURIComponent(u).split(/[\\/]/).pop()!) }
  const { TGALoader } = await import('three/addons/loaders/TGALoader.js'); M.addHandler(/\.tga$/i, new TGALoader(M))
  // Ces formats donnent leurs couleurs en sRGB : three.js les convertit pendant la lecture, et seulement là.
  const srgb = <T,>(f: () => T): T => { THREE.ColorManagement.enabled = true; try { return f() } finally { THREE.ColorManagement.enabled = false } }, text = () => new TextDecoder().decode(data), one = (g: THREE.BufferGeometry) => { if (!g.attributes.normal) g.computeVertexNormals(); return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: g.attributes.color ? 0xffffff : 0xb0b0b0, roughness: 0.6, vertexColors: !!g.attributes.color, side: THREE.DoubleSide })) }
  const settled = () => new Promise<void>(ok => { let busy = true; const end = () => { if (busy) { busy = false; ok() } }; M.onLoad = end; setTimeout(() => { if (!pending) end() }, 60); setTimeout(end, 30000) }); let pending = 0; M.onStart = () => { pending++ }
  let root: THREE.Object3D, clips: THREE.AnimationClip[] = []
  if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'), L = new GLTFLoader(M), head = ext === 'glb' ? new TextDecoder().decode(data.slice(20, 20 + new DataView(data).getUint32(12, true))) : text()
    if (/EXT_meshopt_compression/.test(head)) L.setMeshoptDecoder((await import('three/addons/libs/meshopt_decoder.module.js')).MeshoptDecoder)
    if (/KHR_draco_mesh_compression/.test(head)) L.setDRACOLoader(await draco(M)); if (/KHR_texture_basisu/.test(head)) throw new Error('Ses textures sont au format KTX2, que Contrechamp ne lit pas. Réexportez-le avec des textures PNG, JPEG ou WebP.')
    const g = await L.parseAsync(data, BASE); root = g.scene; clips = g.animations
  } else if (ext === 'fbx') { const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js'), w = settled(), g = srgb(() => new FBXLoader(M).parse(data, BASE)); await w; root = g; clips = g.animations }
  else if (ext === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js'), s = text(), L = new OBJLoader(M), lib = s.match(/^mtllib\s+(.+?)\s*$/m)?.[1]
    if (lib) { const t = await fetch(address(lib.replace(/\\/g, '/'))).then(r => r.ok ? r.text() : '').catch(() => ''); if (t) { const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js'), w = settled(); srgb(() => { const m = new MTLLoader(M).parse(t, BASE + (lib.includes('/') ? lib.replace(/[^/]*$/, '') : '')); m.preload(); L.setMaterials(m) }); await w } else lost.add(lib) }
    root = srgb(() => L.parse(s))
  } else if (ext === 'stl') { const { STLLoader } = await import('three/addons/loaders/STLLoader.js'); root = one(new STLLoader(M).parse(data)) }
  else if (ext === 'ply') { const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js'); root = one(srgb(() => new PLYLoader(M).parse(data))) }
  else if (/^usd/.test(ext)) { const { USDLoader } = await import('three/addons/loaders/USDLoader.js'), w = settled(), g = new USDLoader(M).parse(data); await w; root = g; clips = (g as any).animations ?? [] }
  else throw new Error('Formats lus : glTF, GLB, FBX, OBJ, STL, PLY, USDZ.')

  let tris = 0; const seen = new Map<THREE.Material, THREE.Material>(), drop: THREE.Object3D[] = [], cams: THREE.Camera[] = []
  root.traverse(o => {
    if ((o as any).isCamera) cams.push(o as THREE.Camera); if ((o as any).isLight || (o as any).isLine || (o as any).isPoints || (o as any).isSprite) { drop.push(o); return }
    const m = o as THREE.Mesh; if (!m.isMesh) return; const g = m.geometry; if (!g.attributes.position) { drop.push(o); return } tris += (g.index?.count ?? g.attributes.position.count) / 3; if (!g.attributes.normal) g.computeVertexNormals()
    m.material = Array.isArray(m.material) ? m.material.map(x => norm(x, seen)) : norm(m.material, seen)
  }); for (const o of drop) if (!cams.includes(o as any)) o.parent?.remove(o)
  if (!tris) throw new Error('Ce fichier ne contient aucune surface à montrer.'); root.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(root, true); if (lost.size) notes.push(`Fichiers absents à côté du modèle : ${[...lost].slice(0, 6).join(', ')}`)
  const out: Model & { notes: string[] } = { id, root, clips, box, cams, tris: Math.round(tris), notes }
  if (cams.length) {
    const { clone } = await import('three/addons/utils/SkeletonUtils.js'), r = clone(root), mix = new THREE.AnimationMixer(r), cl = clips[0]; if (cl) mix.clipAction(cl).play(); let cam: THREE.PerspectiveCamera | undefined; r.traverse(o => { if (!cam && (o as any).isPerspectiveCamera) cam = o as any })
    if (cam) out.camera = t => { if (cl) mix.setTime(Math.min(Math.max(0, t), cl.duration - 1e-4)); r.updateMatrixWorld(true); const m = cam!.matrixWorld.toArray() as M4, s = [0, 4, 8].map(i => Math.hypot(m[i], m[i + 1], m[i + 2]) || 1); return { m: m.map((v, i) => i < 12 && i % 4 < 3 ? v / s[i >> 2] : v), fovy: cam!.fov } }
  }
  return out
}
/** Toute matière devient physique, dans les couleurs du moteur. */
function norm(m: THREE.Material, seen: Map<THREE.Material, THREE.Material>): THREE.Material {
  const hit = seen.get(m); if (hit) return hit; const a = m as any; let o: any = m
  if (a.isMeshPhongMaterial || a.isMeshLambertMaterial || a.isMeshToonMaterial) o = new THREE.MeshStandardMaterial({ name: a.name, color: a.color, map: a.map, normalMap: a.normalMap, normalScale: a.normalScale, bumpMap: a.bumpMap, bumpScale: a.bumpScale, emissive: a.emissive, emissiveMap: a.emissiveMap, emissiveIntensity: a.emissiveIntensity, alphaMap: a.alphaMap, aoMap: a.aoMap, opacity: a.opacity, transparent: a.transparent, side: a.side, vertexColors: a.vertexColors, flatShading: a.flatShading, roughness: Math.min(1, Math.max(0.05, Math.sqrt(2 / ((a.shininess ?? 10) + 2)))), metalness: 0 })
  o.premultipliedAlpha = true; o.defines = { ...o.defines, FROM709: '' }; for (const k of ['color', 'emissive', 'sheenColor', 'specularColor', 'attenuationColor']) if (o[k]?.isColor) toAp1(o[k]); if (o.map) { o.map.anisotropy = 8 } o.needsUpdate = true; seen.set(m, o); return o
}
async function draco(M: THREE.LoadingManager) {
  const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js'), D = new DRACOLoader(M) as any; D.setDecoderConfig({ type: 'js' }); const src = await DRACO.text(); D._loadLibrary = () => Promise.resolve(src); return D
}
/** Décodeur Draco, livré avec l'application. */
export const DRACO: { text: () => Promise<string> } = { text: async () => { throw new Error('Décodeur Draco absent.') } }
